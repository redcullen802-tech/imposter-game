"use strict";

const http = require("http");
const path = require("path");
const express = require("express");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const { RoomStore, cleanName } = require("./lib/rooms");

const SIX_HOURS = 6 * 60 * 60 * 1000;

function publicOrigin(headers = {}, secure = false) {
  const forwardedProto = String(headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim();
  const proto = forwardedProto || (secure ? "https" : "http");
  const host = String(headers["x-forwarded-host"] || headers.host || "")
    .split(",")[0]
    .trim();
  return `${proto}://${host}`;
}

function createApp() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const rooms = new RoomStore();
  const bindings = new Map();

  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(express.static(path.join(__dirname, "public")));

  app.get("/health", (req, res) => {
    res.json({ ok: true });
  });

  app.get("/join/:code", (req, res) => {
    const code = String(req.params.code || "").toUpperCase().replace(/[^A-Z]/g, "");
    res.redirect(302, `/?room=${code}`);
  });

  app.get("/api/rooms/:code/qr", async (req, res) => {
    const code = String(req.params.code || "").toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).type("text/plain").send("Room not found");
      return;
    }
    const url = `${publicOrigin(req.headers, req.secure)}/?room=${room.code}`;
    try {
      const png = await QRCode.toBuffer(url, {
        width: 512,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#1a0b12", light: "#fff8ef" },
      });
      res.setHeader("Cache-Control", "no-store");
      res.type("png").send(png);
    } catch (error) {
      res.status(500).type("text/plain").send("Could not make a QR code");
    }
  });

  function push(room) {
    for (const person of room.players) {
      if (!person.socketId) continue;
      io.to(person.socketId).emit("state", room.view(person.id));
    }
  }

  function bind(socket, room, player) {
    const previous = room.bindSocket(player.id, socket.id);
    if (previous) {
      bindings.delete(previous);
      io.to(previous).emit("replaced", {
        message: "This game is open on another screen now.",
      });
    }
    bindings.set(socket.id, { code: room.code, playerId: player.id });
    socket.join(room.code);
  }

  function reply(socket, cb, payload) {
    if (typeof cb === "function") cb(payload);
    else if (!payload.ok) socket.emit("problem", { message: payload.error });
  }

  function handle(socket, event, fn) {
    socket.on(event, (payload, cb) => {
      try {
        const state = fn(payload || {}, socket);
        reply(socket, cb, { ok: true, state });
      } catch (error) {
        reply(socket, cb, {
          ok: false,
          error: error.message || "Something went wrong.",
        });
      }
    });
  }

  function withPlayer(socket, fn) {
    const binding = bindings.get(socket.id);
    if (!binding) throw new Error("Join a room first.");
    const room = rooms.get(binding.code);
    if (!room) throw new Error("That room has ended.");
    const player = room.player(binding.playerId);
    if (!player) throw new Error("You are not in this room.");
    return fn(room, player);
  }

  function mutate(socket, fn) {
    return withPlayer(socket, (room, player) => {
      fn(room, player);
      push(room);
      return room.view(player.id);
    });
  }

  io.on("connection", (socket) => {
    handle(socket, "createRoom", (payload) => {
      cleanName(payload.name);
      const room = rooms.create(publicOrigin(socket.handshake.headers, socket.handshake.secure));
      room.onChange = () => push(room);
      const { player } = room.addPlayer({ name: payload.name, isHost: true });
      bind(socket, room, player);
      push(room);
      return room.view(player.id);
    });

    handle(socket, "joinRoom", (payload) => {
      const code = String(payload.code || "").toUpperCase().replace(/[^A-Z]/g, "");
      const room = rooms.get(code);
      if (!room) throw new Error("No room with that code. Check the four letters.");
      room.onChange = () => push(room);
      const { player } = room.addPlayer({
        name: payload.name,
        token: payload.token ? String(payload.token) : "",
      });
      bind(socket, room, player);
      room.refreshGates();
      push(room);
      return room.view(player.id);
    });

    handle(socket, "updateSettings", (payload) =>
      mutate(socket, (room, player) => room.updateSettings(player.id, payload))
    );
    handle(socket, "addCategory", (payload) =>
      mutate(socket, (room, player) => room.addCategory(player.id, payload.name))
    );
    handle(socket, "renameCategory", (payload) =>
      mutate(socket, (room, player) =>
        room.renameCategory(player.id, payload.categoryId, payload.name)
      )
    );
    handle(socket, "deleteCategory", (payload) =>
      mutate(socket, (room, player) => room.deleteCategory(player.id, payload.categoryId))
    );
    handle(socket, "resetCategory", (payload) =>
      mutate(socket, (room, player) => room.resetCategory(player.id, payload.categoryId))
    );
    handle(socket, "addWord", (payload) =>
      mutate(socket, (room, player) =>
        room.addWord(player.id, payload.categoryId, payload.word, payload.decoy)
      )
    );
    handle(socket, "updateWord", (payload) =>
      mutate(socket, (room, player) =>
        room.updateWord(player.id, payload.categoryId, payload.index, payload.word, payload.decoy)
      )
    );
    handle(socket, "deleteWord", (payload) =>
      mutate(socket, (room, player) =>
        room.deleteWord(player.id, payload.categoryId, payload.index)
      )
    );
    function dropPlayer(room, removed, message) {
      const socketIds = [];
      for (const [socketId, binding] of bindings) {
        if (binding.playerId === removed.id || socketId === removed.socketId) {
          socketIds.push(socketId);
        }
      }
      for (const socketId of socketIds) bindings.delete(socketId);
      for (const socketId of new Set([removed.socketId, ...socketIds].filter(Boolean))) {
        io.to(socketId).emit("kicked", { message });
      }
      push(room);
    }

    handle(socket, "removePlayer", (payload) =>
      withPlayer(socket, (room, player) => {
        const removed = room.removePlayer(player.id, payload.playerId);
        dropPlayer(room, removed, "The host removed you from the game.");
        return room.view(player.id);
      })
    );
    handle(socket, "leaveRoom", () =>
      withPlayer(socket, (room, player) => {
        const removed = room.leave(player.id);
        dropPlayer(room, removed, "You left the room.");
        return null;
      })
    );
    handle(socket, "startGame", () =>
      mutate(socket, (room, player) => room.startRound(player.id))
    );
    handle(socket, "readyUp", () =>
      mutate(socket, (room, player) => room.readyUp(player.id))
    );
    handle(socket, "startClues", () =>
      mutate(socket, (room, player) => room.forceClues(player.id))
    );
    handle(socket, "nextClue", () =>
      mutate(socket, (room, player) => room.nextClue(player.id))
    );
    handle(socket, "skipDiscussion", () =>
      mutate(socket, (room, player) => room.skipDiscussion(player.id))
    );
    handle(socket, "castVote", (payload) =>
      mutate(socket, (room, player) => room.castVote(player.id, payload.targetId))
    );
    handle(socket, "submitGuess", (payload) =>
      mutate(socket, (room, player) => room.submitGuess(player.id, payload.text))
    );
    handle(socket, "skipGuess", () =>
      mutate(socket, (room, player) => room.skipGuess(player.id))
    );
    handle(socket, "nextRound", () =>
      mutate(socket, (room, player) => room.startRound(player.id))
    );
    handle(socket, "endGame", () =>
      mutate(socket, (room, player) => room.endGame(player.id))
    );
    handle(socket, "playAgain", () =>
      mutate(socket, (room, player) => room.playAgain(player.id))
    );

    socket.on("disconnect", () => {
      const binding = bindings.get(socket.id);
      bindings.delete(socket.id);
      if (!binding) return;
      const room = rooms.get(binding.code);
      if (!room) return;
      room.disconnect(binding.playerId, socket.id);
      push(room);
    });
  });

  const sweep = setInterval(() => rooms.sweep(SIX_HOURS), 10 * 60 * 1000);
  sweep.unref?.();

  return { app, server, io, rooms, bindings };
}

function start(port = process.env.PORT || 3000) {
  const ctx = createApp();
  return new Promise((resolve) => {
    ctx.server.listen(port, "0.0.0.0", () => {
      const address = ctx.server.address();
      resolve({ ...ctx, port: address.port });
    });
  });
}

if (require.main === module) {
  start().then(({ port }) => {
    console.log(`Imposter listening on ${port}`);
  });
}

module.exports = { createApp, start, publicOrigin };
