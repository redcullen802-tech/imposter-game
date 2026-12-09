"use strict";

const { describe, test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");
const { start, publicOrigin } = require("../server");
const { scoreRound, sameWord, rankPlayers } = require("../lib/game");
const { BUILTIN_CATEGORIES } = require("../lib/words");

describe("rules", () => {
  test("every built-in word has its own decoy", () => {
    assert.equal(BUILTIN_CATEGORIES.length, 3);
    for (const category of BUILTIN_CATEGORIES) {
      assert.equal(category.words.length, 25, category.name);
      const seen = new Set();
      for (const [word, decoy] of category.words) {
        assert.ok(word && decoy, category.name);
        assert.notEqual(word.toLowerCase(), decoy.toLowerCase());
        assert.equal(seen.has(word.toLowerCase()), false);
        seen.add(word.toLowerCase());
      }
    }
  });

  test("normalises guesses and ranks ties", () => {
    assert.equal(sameWord("  BaCoN   bAp ", "Bacon bap"), true);
    assert.equal(sameWord("bacon", "Bacon bap"), false);
    assert.equal(sameWord("   ", "Bacon bap"), false);
    const ranked = rankPlayers([
      { id: "a", name: "Sam", score: 2, connected: true },
      { id: "b", name: "Alex", score: 6, connected: true },
      { id: "c", name: "Priya", score: 2, connected: true },
    ]);
    assert.deepEqual(
      ranked.map((person) => [person.name, person.place]),
      [
        ["Alex", 1],
        ["Priya", 2],
        ["Sam", 2],
      ]
    );
  });

  test("a tie lets every imposter escape", () => {
    const scored = scoreRound({
      playerIds: ["a", "b", "c", "d"],
      imposterIds: ["a"],
      votes: { a: "b", b: "a", c: "a", d: "b" },
      guessCorrect: true,
    });
    assert.equal(scored.tie, true);
    assert.equal(scored.caught, false);
    assert.deepEqual(scored.deltas, { a: 3, b: 0, c: 0, d: 0 });
  });

  test("two imposters: only the voted-out one has to guess", () => {
    const wrong = scoreRound({
      playerIds: ["a", "b", "c", "d"],
      imposterIds: ["a", "b"],
      votes: { a: "c", b: "a", c: "a", d: "a" },
      guessCorrect: false,
    });
    assert.equal(wrong.caughtId, "a");
    assert.deepEqual(wrong.deltas, { a: 0, b: 3, c: 2, d: 2 });

    const right = scoreRound({
      playerIds: ["a", "b", "c", "d"],
      imposterIds: ["a", "b"],
      votes: { a: "c", b: "a", c: "a", d: "a" },
      guessCorrect: true,
    });
    assert.deepEqual(right.deltas, { a: 3, b: 3, c: 2, d: 2 });

    const missed = scoreRound({
      playerIds: ["a", "b", "c", "d"],
      imposterIds: ["a", "b"],
      votes: { a: "c", b: "c", c: "a", d: "c" },
      guessCorrect: true,
    });
    assert.equal(missed.caught, false);
    assert.deepEqual(missed.deltas, { a: 3, b: 3, c: 0, d: 0 });
  });

  test("builds the public join origin from the request host", () => {
    assert.equal(publicOrigin({ host: "localhost:3000" }, false), "http://localhost:3000");
    assert.equal(
      publicOrigin(
        { "x-forwarded-proto": "https", "x-forwarded-host": "game.onrender.com" },
        false
      ),
      "https://game.onrender.com"
    );
  });
});

describe("four phones play a full game", { concurrency: 1 }, () => {
  let ctx;

  before(async () => {
    ctx = await start(0);
  });

  after(async () => {
    ctx.rooms.clearAllTimers();
    ctx.io.close();
    await new Promise((resolve) => ctx.server.close(resolve));
  });

  function connect() {
    const socket = io(`http://127.0.0.1:${ctx.port}`, {
      transports: ["websocket"],
      forceNew: true,
    });
    const box = { state: null, kicked: null };
    socket.on("state", (next) => {
      box.state = next;
    });
    socket.on("kicked", (payload) => {
      box.kicked = payload;
    });
    return { socket, box };
  }

  function emit(socket, event, data = {}) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no reply for ${event}`)), 4000);
      socket.emit(event, data, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
    });
  }

  async function act(client, event, data) {
    const res = await emit(client.socket, event, data);
    if (res?.state) client.box.state = res.state;
    if (!res?.ok) throw new Error(`${event}: ${res?.error || "failed"}`);
    return res;
  }

  async function waitFor(box, pred, label) {
    const started = Date.now();
    while (Date.now() - started < 5000) {
      if (box.state && pred(box.state)) return box.state;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`timed out waiting for ${label} (phase ${box.state?.phase})`);
  }

  async function settle(players, pred, label) {
    const states = [];
    for (const player of players) states.push(await waitFor(player.box, pred, label));
    return states;
  }

  function byId(players) {
    return Object.fromEntries(players.map((player) => [player.box.state.you.id, player]));
  }

  async function playClues(players) {
    for (let guard = 0; guard < 20; guard += 1) {
      const snapshot = players[0].box.state;
      if (snapshot.phase !== "clues") return;
      const speakerId = snapshot.clues.speakerId;
      const said = snapshot.clues.said;
      const speaker = players.find((player) => player.box.state.you.id === speakerId);
      if (!speaker) throw new Error(`no client for speaker ${speakerId}`);
      await act(speaker, "nextClue");
      await settle(
        players,
        (next) => next.phase !== "clues" || next.clues.said !== said,
        "next clue"
      );
    }
    throw new Error("clues never finished");
  }

  test("join, clues, timer, tie, guess, rejoin, remove, podium", { timeout: 30000 }, async () => {
    const opened = [];
    const open = (name) => {
      const client = connect();
      opened.push(client);
      client.name = name;
      return client;
    };
    try {
      const host = open("Alex");
      await act(host, "createRoom", { name: "Alex" });
      const code = host.box.state.code;
      assert.match(code, /^[A-Z]{4}$/);
      assert.equal(host.box.state.joinUrl, `http://127.0.0.1:${ctx.port}/?room=${code}`);
      assert.equal(host.box.state.you.isHost, true);

      const page = await fetch(`http://127.0.0.1:${ctx.port}/`);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /Imposter/);
      const qr = await fetch(`http://127.0.0.1:${ctx.port}/api/rooms/${code}/qr`);
      assert.equal(qr.headers.get("content-type"), "image/png");
      const png = Buffer.from(await qr.arrayBuffer());
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");

      const sam = open("Sam");
      await act(sam, "joinRoom", { code, name: "Sam" });
      const early = await emit(host.socket, "startGame", {});
      assert.equal(early.ok, false);
      assert.match(early.error, /at least 3/);

      const priya = open("Priya");
      const jordan = open("Jordan");
      await act(priya, "joinRoom", { code, name: "Priya" });
      await act(jordan, "joinRoom", { code, name: "Jordan" });
      const players = [host, sam, priya, jordan];
      await settle(players, (next) => next.players.length === 4, "four players");

      const mo = open("Mo");
      await act(mo, "joinRoom", { code, name: "Mo" });
      const moId = mo.box.state.you.id;
      const removed = await emit(sam.socket, "removePlayer", { playerId: moId });
      assert.equal(removed.ok, false);
      await act(host, "removePlayer", { playerId: moId });
      await waitFor(mo.box, () => mo.box.kicked, "Mo kicked");
      assert.match(mo.box.kicked.message, /removed/);
      await settle(players, (next) => next.players.every((person) => person.name !== "Mo"), "Mo gone");

      await act(host, "updateSettings", {
        categoryId: "site",
        imposterCount: 1,
        clueRounds: 2,
        discussionSeconds: 2,
        imposterSees: "label",
      });
      await waitFor(sam.box, (next) => next.settings.discussionSeconds === 2, "settings");

      const notHost = await emit(sam.socket, "startGame", {});
      assert.equal(notHost.ok, false);
      await act(host, "startGame");
      await settle(players, (next) => next.phase === "cards" && next.you.card, "cards");

      const secret = players.find((player) => player.box.state.you.card.role === "crew").box.state
        .you.card.text;
      const crewTexts = new Set();
      let imposterId = null;
      for (const player of players) {
        const card = player.box.state.you.card;
        assert.equal(card.category, "Site Life");
        if (card.role === "crew") crewTexts.add(card.text);
        else {
          imposterId = player.box.state.you.id;
          assert.equal(card.text, "YOU ARE THE IMPOSTER");
          assert.equal(JSON.stringify(player.box.state.categories).includes(secret), false);
          assert.equal(player.box.state.result, undefined);
          assert.equal(JSON.stringify(player.box.state).includes(secret), false);
        }
      }
      assert.equal(crewTexts.size, 1);
      assert.ok(imposterId);

      for (const player of players.slice(0, 3)) await act(player, "readyUp");
      assert.equal(host.box.state.phase, "cards");
      await act(players[3], "readyUp");
      await settle(players, (next) => next.phase === "clues", "clues");
      const firstSpeaker = host.box.state.clues.speakerId;
      const order = host.box.state.order.map((person) => person.id);
      assert.equal(host.box.state.clues.totalRounds, 2);
      for (const player of players) {
        assert.equal(player.box.state.clues.speakerId, firstSpeaker);
      }

      await playClues(players);
      await settle(players, (next) => next.phase === "discussion", "discussion");
      const ends = players.map((player) => player.box.state.discussion.endsAt);
      assert.equal(new Set(ends).size, 1);
      assert.ok(ends[0] >= players[0].box.state.serverNow);
      assert.ok(ends[0] - players[0].box.state.serverNow <= 2500);

      await settle(players, (next) => next.phase === "voting", "voting");
      const ids = host.box.state.order.map((person) => person.id);
      const clients = byId(players);
      const selfVote = await emit(clients[ids[0]].socket, "castVote", { targetId: ids[0] });
      assert.equal(selfVote.ok, false);
      assert.match(selfVote.error, /yourself/);

      await act(clients[ids[0]], "castVote", { targetId: ids[1] });
      await settle(players, (next) => next.phase === "voting", "still voting");
      assert.deepEqual(Object.keys(host.box.state.voting).sort(), ["votedIds", "waitingNames"]);
      assert.equal(host.box.state.result, undefined);
      const imposterDuringVote = players.find((player) => player.box.state.you.id === imposterId);
      assert.equal(JSON.stringify(imposterDuringVote.box.state).includes(secret), false);

      await act(clients[ids[1]], "castVote", { targetId: ids[0] });
      await act(clients[ids[2]], "castVote", { targetId: ids[0] });
      await act(clients[ids[3]], "castVote", { targetId: ids[1] });
      await settle(players, (next) => next.phase === "results", "tie result");
      for (const player of players) {
        assert.equal(player.box.state.result.tie, true);
        assert.equal(player.box.state.result.escaped, true);
        assert.equal(player.box.state.result.word, secret);
        assert.equal(player.box.state.result.guess, null);
      }
      assert.equal(clients[imposterId].box.state.you.score, 3);
      for (const player of players) {
        if (player.box.state.you.id !== imposterId) assert.equal(player.box.state.you.score, 0);
      }

      const wordOne = secret;
      await act(host, "nextRound");
      await settle(players, (next) => next.phase === "cards" && next.roundNumber === 2, "round 2");
      const secretTwo = players.find((player) => player.box.state.you.card.role === "crew").box
        .state.you.card.text;
      assert.notEqual(secretTwo, wordOne);
      assert.equal(ctx.rooms.get(code).used.size, 2);
      const imposterTwo = players.find((player) => player.box.state.you.card.role === "imposter");
      assert.equal(imposterTwo.box.state.you.card.text, "YOU ARE THE IMPOSTER");

      await act(host, "startClues");
      await settle(players, (next) => next.phase === "clues", "round 2 clues");
      const secondSpeaker = host.box.state.clues.speakerId;
      const expectedSpeaker = order[(order.indexOf(firstSpeaker) + 1) % order.length];
      assert.equal(secondSpeaker, expectedSpeaker);

      await playClues(players);
      await settle(players, (next) => next.phase === "voting", "round 2 vote");
      const caughtId = players.find((player) => player.box.state.you.card.role === "imposter").box
        .state.you.id;
      const crewIds = players
        .map((player) => player.box.state.you.id)
        .filter((id) => id !== caughtId);
      await act(clients[caughtId], "castVote", { targetId: crewIds[0] });
      for (const id of crewIds) await act(clients[id], "castVote", { targetId: caughtId });
      await settle(players, (next) => next.phase === "guess", "guess");
      assert.equal(host.box.state.guess.caughtId, caughtId);

      const beforeRoundTwo = Object.fromEntries(
        players.map((player) => [player.box.state.you.id, player.box.state.you.score])
      );
      const messy = `  ${secretTwo.toUpperCase().replace(/ /g, "   ")}  `;
      await act(clients[caughtId], "submitGuess", { text: messy });
      await settle(players, (next) => next.phase === "results", "guess result");
      assert.equal(host.box.state.result.guess.correct, true);
      assert.equal(host.box.state.result.caught.id, caughtId);
      for (const player of players) {
        const id = player.box.state.you.id;
        const expected = beforeRoundTwo[id] + (id === caughtId ? 3 : 2);
        assert.equal(player.box.state.you.score, expected);
      }

      const hostToken = host.box.state.you.token;
      const hostScore = host.box.state.you.score;
      const hostId = host.box.state.you.id;
      const nonHostCrew = crewIds.filter((id) => id !== hostId);
      const crewRejoin = players.find((player) => player.box.state.you.id === nonHostCrew[0]);
      const crewId = crewRejoin.box.state.you.id;
      const crewName = crewRejoin.box.state.you.name;
      const crewScore = crewRejoin.box.state.you.score;

      host.socket.disconnect();
      await waitFor(
        sam.box,
        (next) => next.players.find((person) => person.id === hostId)?.connected === false,
        "host away"
      );
      const hostAgain = open("Alex again");
      await act(hostAgain, "joinRoom", { code, name: "Alex", token: hostToken });
      assert.equal(hostAgain.box.state.you.id, hostId);
      assert.equal(hostAgain.box.state.you.isHost, true);
      assert.equal(hostAgain.box.state.you.score, hostScore);
      assert.equal(
        hostAgain.box.state.players.filter((person) => person.id === hostId).length,
        1
      );

      crewRejoin.socket.disconnect();
      await waitFor(
        hostAgain.box,
        (next) => next.players.find((person) => person.id === crewId)?.connected === false,
        "crew away"
      );
      const crewAgain = open("crew again");
      await act(crewAgain, "joinRoom", { code, name: crewName, token: "wrong-token" });
      assert.equal(crewAgain.box.state.you.id, crewId);
      assert.equal(crewAgain.box.state.you.score, crewScore);

      const victimId = nonHostCrew.find((id) => id !== crewId);
      const victim = players.find((player) => player.box.state.you.id === victimId);
      await act(hostAgain, "removePlayer", { playerId: victimId });
      await waitFor(victim.box, () => victim.box.kicked, "victim kicked");
      assert.equal(
        hostAgain.box.state.players.some((person) => person.id === victimId),
        false
      );

      await act(hostAgain, "endGame");
      assert.equal(hostAgain.box.state.phase, "podium");
      const podium = hostAgain.box.state.podium;
      const ranked = [...hostAgain.box.state.players].sort(
        (a, b) => b.score - a.score || a.name.localeCompare(b.name, "en")
      );
      assert.equal(podium.length, 3);
      assert.deepEqual(
        podium.map((person) => person.id),
        ranked.map((person) => person.id)
      );
      let place = 1;
      podium.forEach((person, index) => {
        if (index > 0 && person.score < podium[index - 1].score) place = index + 1;
        assert.equal(person.place, place);
        assert.equal(person.score, ranked[index].score);
      });
      assert.equal(
        podium.some((person) => person.id === victimId),
        false
      );
      assert.ok(podium[0].score >= podium[podium.length - 1].score);
    } finally {
      for (const client of opened) client.socket.disconnect();
    }
  });

  test("custom words, decoy cards, and two-imposter scoring", { timeout: 20000 }, async () => {
    const opened = [];
    const open = () => {
      const client = connect();
      opened.push(client);
      return client;
    };
    try {
      const host = open();
      await act(host, "createRoom", { name: "Host" });
      const code = host.box.state.code;
      const names = ["Riley", "Casey", "Drew"];
      const players = [host];
      for (const name of names) {
        const player = open();
        await act(player, "joinRoom", { code, name });
        players.push(player);
      }
      await act(host, "addCategory", { name: "Test Kit" });
      const category = host.box.state.categories.find((item) => item.name === "Test Kit");
      await act(host, "addWord", { categoryId: category.id, word: "Alpha", decoy: "Beta" });
      await act(host, "addWord", { categoryId: category.id, word: "Gamma", decoy: "Delta" });
      await act(host, "updateWord", {
        categoryId: category.id,
        index: 0,
        word: "Alpha",
        decoy: "Beta plus",
      });
      const edited = host.box.state.categories.find((item) => item.id === category.id);
      assert.equal(edited.words[0].decoy, "Beta plus");
      assert.equal(players[1].box.state.categories.find((item) => item.id === category.id).words, undefined);

      await act(host, "updateSettings", {
        categoryId: category.id,
        imposterCount: 2,
        clueRounds: 1,
        discussionSeconds: 1,
        imposterSees: "decoy",
      });
      const tooFew = await emit(host.socket, "updateSettings", { imposterCount: 3 });
      assert.equal(tooFew.ok, false);

      await act(host, "startGame");
      await settle(players, (next) => next.phase === "cards", "decoy cards");
      const imposters = players.filter((player) => player.box.state.you.card.role === "imposter");
      const crew = players.filter((player) => player.box.state.you.card.role === "crew");
      assert.equal(imposters.length, 2);
      assert.equal(crew.length, 2);
      const secret = crew[0].box.state.you.card.text;
      const expectedDecoy = secret === "Alpha" ? "Beta plus" : "Delta";
      assert.ok(secret === "Alpha" || secret === "Gamma");
      for (const player of imposters) {
        assert.equal(player.box.state.you.card.text, expectedDecoy);
        assert.equal(player.box.state.you.card.mode, "decoy");
        assert.equal(JSON.stringify(player.box.state).includes(secret), false);
      }
      for (const player of crew) assert.equal(player.box.state.you.card.text, secret);

      await act(host, "startClues");
      await playClues(players);
      await settle(players, (next) => next.phase === "voting", "decoy vote");
      const caught = imposters[0];
      const other = imposters[1];
      const clients = byId(players);
      await act(caught, "castVote", { targetId: crew[0].box.state.you.id });
      await act(other, "castVote", { targetId: caught.box.state.you.id });
      for (const player of crew) {
        await act(player, "castVote", { targetId: caught.box.state.you.id });
      }
      await settle(players, (next) => next.phase === "guess", "two-imposter guess");
      await act(caught, "submitGuess", { text: "nope" });
      await settle(players, (next) => next.phase === "results", "two-imposter result");
      assert.equal(host.box.state.result.guess.correct, false);
      assert.equal(clients[caught.box.state.you.id].box.state.you.score, 0);
      assert.equal(clients[other.box.state.you.id].box.state.you.score, 3);
      for (const player of crew) assert.equal(player.box.state.you.score, 2);

      await act(host, "nextRound");
      await settle(players, (next) => next.phase === "cards" && next.roundNumber === 2, "second word");
      const crewCard = players.find((player) => player.box.state.you.card.role === "crew").box.state
        .you.card.text;
      const decoyCard = players.find((player) => player.box.state.you.card.role === "imposter").box
        .state.you.card.text;
      assert.equal(crewCard, secret === "Alpha" ? "Gamma" : "Alpha");
      assert.equal(decoyCard, secret === "Alpha" ? "Delta" : "Beta plus");
      assert.notEqual(crewCard, secret);
      assert.equal(ctx.rooms.get(code).used.size, 2);
    } finally {
      for (const client of opened) client.socket.disconnect();
    }
  });
});
