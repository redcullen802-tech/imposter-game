"use strict";

const crypto = require("crypto");
const { cloneCategories, BUILTIN_CATEGORIES } = require("./words");
const { normalize, sameWord, scoreRound, rankPlayers } = require("./game");

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const PHASES_WITH_CARD = new Set([
  "cards",
  "clues",
  "discussion",
  "voting",
  "guess",
  "results",
]);

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

function cleanName(name) {
  const cleaned = String(name || "").replace(/\s+/g, " ").trim();
  if (cleaned.length < 1 || cleaned.length > 16) {
    throw new Error("Use a name between 1 and 16 characters.");
  }
  if (!/^[\p{L}\p{N} '`.\-]+$/u.test(cleaned)) {
    throw new Error("Use letters and numbers in your name.");
  }
  return cleaned;
}

function cleanLabel(value, max, label) {
  const cleaned = String(value || "").replace(/\s+/g, " ").trim();
  if (cleaned.length < 1 || cleaned.length > max) {
    throw new Error(`${label} must be 1 to ${max} characters.`);
  }
  if (/[<>]/.test(cleaned)) {
    throw new Error(`${label} cannot contain < or >.`);
  }
  return cleaned;
}

function wordKey(categoryId, word) {
  return `${categoryId}::${normalize(word)}`;
}

function makeCode(used) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    let code = "";
    for (let i = 0; i < 4; i += 1) {
      code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
    if (!used.has(code)) return code;
  }
  throw new Error("Could not create a room code. Try again.");
}

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

class Room {
  constructor(code, origin) {
    this.code = code;
    this.origin = origin;
    this.phase = "lobby";
    this.players = [];
    this.settings = {
      categoryId: "random",
      imposterCount: 1,
      clueRounds: 2,
      discussionSeconds: 60,
      imposterSees: "label",
    };
    this.categories = cloneCategories();
    this.used = new Set();
    this.round = null;
    this.roundNumber = 0;
    this.lastStartIndex = null;
    this.createdAt = Date.now();
    this.emptySince = null;
    this._timer = null;
    this.onChange = null;
  }

  player(id) {
    return this.players.find((person) => person.id === id) || null;
  }

  host() {
    return this.players.find((person) => person.isHost) || null;
  }

  assertHost(playerId) {
    const player = this.player(playerId);
    if (!player?.isHost) throw new Error("Only the host can do that.");
    return player;
  }

  assertLobby(message) {
    if (this.phase !== "lobby") {
      throw new Error(message || "You can only change that in the lobby.");
    }
  }

  clearTimer() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
  }

  touchPresence() {
    const anyone = this.players.some((person) => person.connected);
    this.emptySince = anyone ? null : Date.now();
  }

  addPlayer({ name, token, isHost = false }) {
    if (token) {
      const existing = this.players.find((person) => person.token === token);
      if (existing) {
        existing.connected = true;
        this.touchPresence();
        return { player: existing, rejoined: true };
      }
    }

    const cleaned = cleanName(name);
    const byName = this.players.find(
      (person) => person.name.toLowerCase() === cleaned.toLowerCase()
    );
    if (byName) {
      if (!byName.connected || byName.token === token) {
        byName.connected = true;
        this.touchPresence();
        return { player: byName, rejoined: true };
      }
      throw new Error("Someone in the room already has that name.");
    }

    if (this.phase !== "lobby") {
      throw new Error(
        "This game has already started. Rejoin with the same name if your phone dropped out."
      );
    }
    if (this.players.length >= 12) {
      throw new Error("This room is full (12 players).");
    }

    const player = {
      id: uid("p"),
      token: uid("t"),
      name: cleaned,
      score: 0,
      connected: true,
      socketId: null,
      isHost: isHost || this.players.length === 0,
    };
    this.players.push(player);
    this.touchPresence();
    return { player, rejoined: false };
  }

  bindSocket(playerId, socketId) {
    const player = this.player(playerId);
    if (!player) return null;
    const previous = player.socketId;
    player.socketId = socketId;
    player.connected = true;
    this.touchPresence();
    return previous && previous !== socketId ? previous : null;
  }

  disconnect(playerId, socketId) {
    const player = this.player(playerId);
    if (!player) return;
    if (socketId && player.socketId && player.socketId !== socketId) return;
    player.connected = false;
    player.socketId = null;
    this.touchPresence();
    this.refreshGates();
  }

  removePlayer(hostId, targetId) {
    this.assertHost(hostId);
    if (hostId === targetId) {
      throw new Error("The host cannot remove themselves.");
    }
    if (!["lobby", "results", "podium"].includes(this.phase)) {
      throw new Error("You can remove players in the lobby or between rounds.");
    }
    const index = this.players.findIndex((person) => person.id === targetId);
    if (index < 0) throw new Error("That player is not in the room.");
    const [removed] = this.players.splice(index, 1);
    this.touchPresence();
    return removed;
  }

  leave(playerId) {
    if (!["lobby", "podium"].includes(this.phase)) {
      throw new Error("Finish this round before leaving. Ask the host to remove you between rounds.");
    }
    const index = this.players.findIndex((person) => person.id === playerId);
    if (index < 0) throw new Error("You are not in this room.");
    const [removed] = this.players.splice(index, 1);
    if (removed.isHost) {
      const nextHost = this.players[0];
      if (nextHost) nextHost.isHost = true;
    }
    this.touchPresence();
    return removed;
  }

  updateSettings(hostId, patch) {
    this.assertHost(hostId);
    this.assertLobby();
    const next = { ...this.settings };
    if (patch.categoryId != null) {
      const categoryId = String(patch.categoryId);
      if (
        categoryId !== "random" &&
        !this.categories.some((category) => category.id === categoryId)
      ) {
        throw new Error("Pick a category from the list.");
      }
      next.categoryId = categoryId;
    }
    if (patch.imposterCount != null) {
      const count = Number(patch.imposterCount);
      if (count !== 1 && count !== 2) {
        throw new Error("Choose 1 or 2 imposters.");
      }
      next.imposterCount = count;
    }
    if (patch.clueRounds != null) {
      const rounds = Number(patch.clueRounds);
      if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5) {
        throw new Error("Clue rounds must be from 1 to 5.");
      }
      next.clueRounds = rounds;
    }
    if (patch.discussionSeconds != null) {
      const seconds = Number(patch.discussionSeconds);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 180) {
        throw new Error("The timer must be between 1 and 180 seconds.");
      }
      next.discussionSeconds = seconds;
    }
    if (patch.imposterSees != null) {
      if (patch.imposterSees !== "label" && patch.imposterSees !== "decoy") {
        throw new Error("Choose the imposter card style.");
      }
      next.imposterSees = patch.imposterSees;
    }
    this.settings = next;
  }

  category(id) {
    return this.categories.find((item) => item.id === id) || null;
  }

  addCategory(hostId, name) {
    this.assertHost(hostId);
    this.assertLobby();
    const cleaned = cleanLabel(name, 32, "Category name");
    if (this.categories.some((item) => normalize(item.name) === normalize(cleaned))) {
      throw new Error("That category already exists.");
    }
    const category = {
      id: uid("c"),
      name: cleaned,
      builtin: false,
      words: [],
    };
    this.categories.push(category);
    return category;
  }

  renameCategory(hostId, categoryId, name) {
    this.assertHost(hostId);
    this.assertLobby();
    const category = this.category(categoryId);
    if (!category) throw new Error("That category has gone.");
    category.name = cleanLabel(name, 32, "Category name");
  }

  deleteCategory(hostId, categoryId) {
    this.assertHost(hostId);
    this.assertLobby();
    if (this.categories.length <= 1) {
      throw new Error("Keep at least one category.");
    }
    const index = this.categories.findIndex((item) => item.id === categoryId);
    if (index < 0) throw new Error("That category has gone.");
    this.categories.splice(index, 1);
    if (this.settings.categoryId === categoryId) this.settings.categoryId = "random";
  }

  resetCategory(hostId, categoryId) {
    this.assertHost(hostId);
    this.assertLobby();
    const original = BUILTIN_CATEGORIES.find((item) => item.id === categoryId);
    if (!original) throw new Error("Only the built-in lists can be reset.");
    const category = this.category(categoryId);
    if (!category) throw new Error("That category has gone.");
    category.name = original.name;
    category.words = original.words.map(([word, decoy]) => ({ word, decoy }));
    category.builtin = true;
  }

  addWord(hostId, categoryId, word, decoy) {
    this.assertHost(hostId);
    this.assertLobby();
    const category = this.requireCategory(categoryId);
    const pair = this.cleanPair(word, decoy);
    if (category.words.some((item) => normalize(item.word) === normalize(pair.word))) {
      throw new Error("That word is already in this category.");
    }
    category.words.push(pair);
  }

  updateWord(hostId, categoryId, index, word, decoy) {
    this.assertHost(hostId);
    this.assertLobby();
    const category = this.requireCategory(categoryId);
    const slot = this.wordAt(category, index);
    const pair = this.cleanPair(word, decoy);
    const duplicate = category.words.some(
      (item, itemIndex) =>
        itemIndex !== slot && normalize(item.word) === normalize(pair.word)
    );
    if (duplicate) throw new Error("That word is already in this category.");
    category.words[slot] = pair;
  }

  deleteWord(hostId, categoryId, index) {
    this.assertHost(hostId);
    this.assertLobby();
    const category = this.requireCategory(categoryId);
    const slot = this.wordAt(category, index);
    category.words.splice(slot, 1);
  }

  requireCategory(categoryId) {
    const category = this.category(categoryId);
    if (!category) throw new Error("That category has gone.");
    return category;
  }

  wordAt(category, index) {
    const slot = Number(index);
    if (!Number.isInteger(slot) || slot < 0 || slot >= category.words.length) {
      throw new Error("That word has gone.");
    }
    return slot;
  }

  cleanPair(word, decoy) {
    const cleanWord = cleanLabel(word, 40, "Word");
    const cleanDecoy = cleanLabel(decoy, 40, "Decoy");
    if (normalize(cleanWord) === normalize(cleanDecoy)) {
      throw new Error("The decoy has to be different from the secret word.");
    }
    return { word: cleanWord, decoy: cleanDecoy };
  }

  unusedWords(category) {
    return category.words.filter(
      (item) =>
        item.word &&
        item.decoy &&
        !this.used.has(wordKey(category.id, item.word))
    );
  }

  pickWord() {
    let category;
    if (this.settings.categoryId === "random") {
      const options = this.categories.filter(
        (item) => this.unusedWords(item).length > 0
      );
      if (!options.length) {
        throw new Error("No words left. Add more words, or end the game.");
      }
      category = options[crypto.randomInt(options.length)];
    } else {
      category = this.category(this.settings.categoryId);
      if (!category) throw new Error("Pick a category first.");
      if (!this.unusedWords(category).length) {
        throw new Error(
          `No words left in ${category.name}. Add words, pick another category, or end the game.`
        );
      }
    }
    const choices = this.unusedWords(category);
    const word = choices[crypto.randomInt(choices.length)];
    this.used.add(wordKey(category.id, word.word));
    return { category, word };
  }

  startRound(hostId) {
    this.assertHost(hostId);
    if (this.phase !== "lobby" && this.phase !== "results") {
      throw new Error("You can only start a round from the lobby or the results.");
    }
    const participants = this.players.filter((person) => person.connected);
    const minimum = this.settings.imposterCount + 2;
    if (participants.length < minimum) {
      throw new Error(
        `Need at least ${minimum} people here for ${this.settings.imposterCount} imposter${
          this.settings.imposterCount > 1 ? "s" : ""
        }.`
      );
    }
    const picked = this.pickWord();
    const imposters = shuffle(participants).slice(0, this.settings.imposterCount);
    const order = participants.map((person) => person.id);
    const startIndex =
      this.lastStartIndex == null
        ? crypto.randomInt(order.length)
        : (this.lastStartIndex + 1) % order.length;
    this.lastStartIndex = startIndex;
    this.roundNumber += 1;
    this.clearTimer();
    this.round = {
      number: this.roundNumber,
      categoryId: picked.category.id,
      categoryName: picked.category.name,
      word: picked.word.word,
      decoy: picked.word.decoy,
      imposterIds: imposters.map((person) => person.id),
      participantIds: order,
      startIndex,
      turnsTaken: 0,
      ready: {},
      votes: {},
      guess: null,
      published: null,
      endsAt: null,
    };
    this.phase = "cards";
  }

  readyUp(playerId) {
    if (this.phase !== "cards") return;
    if (!this.round.participantIds.includes(playerId)) return;
    this.round.ready[playerId] = true;
    this.maybeStartClues();
  }

  maybeStartClues() {
    if (this.phase !== "cards") return;
    const needed = this.connectedParticipants();
    if (needed.length && needed.every((id) => this.round.ready[id])) {
      this.phase = "clues";
    }
  }

  forceClues(hostId) {
    this.assertHost(hostId);
    if (this.phase !== "cards") throw new Error("Clues have already started.");
    this.phase = "clues";
  }

  currentSpeakerId() {
    const ids = this.round.participantIds;
    const index = (this.round.startIndex + this.round.turnsTaken) % ids.length;
    return ids[index];
  }

  nextClue(playerId) {
    if (this.phase !== "clues") throw new Error("It is not time for clues.");
    const speakerId = this.currentSpeakerId();
    const player = this.player(playerId);
    if (playerId !== speakerId && !player?.isHost) {
      throw new Error("Wait for the speaker, or for the host to skip.");
    }
    const total = this.settings.clueRounds * this.round.participantIds.length;
    this.round.turnsTaken += 1;
    if (this.round.turnsTaken >= total) this.beginDiscussion();
  }

  beginDiscussion() {
    this.phase = "discussion";
    const ms = this.settings.discussionSeconds * 1000;
    this.round.endsAt = Date.now() + ms;
    this.clearTimer();
    this._timer = setTimeout(() => {
      if (this.phase !== "discussion") return;
      this.beginVoting();
      if (this.onChange) this.onChange();
    }, ms);
  }

  skipDiscussion(hostId) {
    this.assertHost(hostId);
    if (this.phase !== "discussion") throw new Error("The timer is not running.");
    this.beginVoting();
  }

  beginVoting() {
    this.clearTimer();
    this.phase = "voting";
    this.round.endsAt = null;
  }

  castVote(playerId, targetId) {
    if (this.phase !== "voting") throw new Error("Voting is closed.");
    if (!this.round.participantIds.includes(playerId)) {
      throw new Error("You are sitting this round out.");
    }
    if (playerId === targetId) throw new Error("You cannot vote for yourself.");
    if (!this.round.participantIds.includes(targetId)) {
      throw new Error("That player is not in this round.");
    }
    const player = this.player(playerId);
    if (!player?.connected) throw new Error("Reconnect before you vote.");
    this.round.votes[playerId] = targetId;
    this.maybeFinishVoting();
  }

  connectedParticipants() {
    if (!this.round) return [];
    return this.round.participantIds.filter((id) => this.player(id)?.connected);
  }

  maybeFinishVoting() {
    if (this.phase !== "voting") return;
    const needed = this.connectedParticipants();
    if (!needed.length) return;
    if (!needed.every((id) => this.round.votes[id])) return;
    this.resolveVote();
  }

  refreshGates() {
    this.maybeStartClues();
    this.maybeFinishVoting();
  }

  resolveVote() {
    const scored = scoreRound({
      playerIds: this.round.participantIds,
      imposterIds: this.round.imposterIds,
      votes: this.round.votes,
      guessCorrect: false,
    });
    this.round.tally = scored;
    if (scored.caught) {
      this.phase = "guess";
      return;
    }
    this.finishRound(false);
  }

  submitGuess(playerId, text) {
    if (this.phase !== "guess") throw new Error("Nobody needs to guess right now.");
    if (playerId !== this.round.tally.caughtId) {
      throw new Error("Only the caught imposter can guess.");
    }
    if (!normalize(text)) throw new Error("Type a guess first.");
    const correct = sameWord(text, this.round.word);
    this.round.guess = {
      text: String(text).trim().replace(/\s+/g, " ").slice(0, 60),
      correct,
      skipped: false,
    };
    this.finishRound(correct);
  }

  skipGuess(hostId) {
    this.assertHost(hostId);
    if (this.phase !== "guess") throw new Error("Nobody needs to guess right now.");
    this.round.guess = { text: "", correct: false, skipped: true };
    this.finishRound(false);
  }

  finishRound(guessCorrect) {
    const scored = scoreRound({
      playerIds: this.round.participantIds,
      imposterIds: this.round.imposterIds,
      votes: this.round.votes,
      guessCorrect,
    });
    for (const [id, delta] of Object.entries(scored.deltas)) {
      const player = this.player(id);
      if (player) player.score += delta;
    }
    this.round.published = this.publish(scored);
    this.phase = "results";
  }

  publish(scored) {
    const nameOf = (id) => this.player(id)?.name || "Player";
    return {
      word: this.round.word,
      decoy: this.round.decoy,
      categoryName: this.round.categoryName,
      imposters: this.round.imposterIds.map((id) => ({ id, name: nameOf(id) })),
      caught: scored.caught
        ? { id: scored.caughtId, name: nameOf(scored.caughtId) }
        : null,
      escaped: !scored.caught,
      tie: scored.tie,
      eliminated: scored.eliminatedId
        ? { id: scored.eliminatedId, name: nameOf(scored.eliminatedId) }
        : null,
      guess: this.round.guess,
      votes: this.round.participantIds
        .filter((id) => this.round.votes[id])
        .map((id) => ({
          voterId: id,
          voterName: nameOf(id),
          targetId: this.round.votes[id],
          targetName: nameOf(this.round.votes[id]),
        })),
      deltas: this.round.participantIds.map((id) => ({
        id,
        name: nameOf(id),
        delta: scored.deltas[id] || 0,
      })),
    };
  }

  endGame(hostId) {
    this.assertHost(hostId);
    if (this.phase === "podium") return;
    if (this.roundNumber === 0) {
      throw new Error("Play a round before ending the game.");
    }
    this.clearTimer();
    this.phase = "podium";
  }

  playAgain(hostId) {
    this.assertHost(hostId);
    if (this.phase !== "podium") throw new Error("Finish the game before starting again.");
    for (const player of this.players) player.score = 0;
    this.used.clear();
    this.round = null;
    this.roundNumber = 0;
    this.lastStartIndex = null;
    this.clearTimer();
    this.phase = "lobby";
  }

  cardFor(playerId) {
    if (!this.round || !PHASES_WITH_CARD.has(this.phase)) return null;
    if (!this.round.participantIds.includes(playerId)) return null;
    const imposter = this.round.imposterIds.includes(playerId);
    if (!imposter) {
      return {
        role: "crew",
        text: this.round.word,
        category: this.round.categoryName,
        mode: "word",
      };
    }
    if (this.settings.imposterSees === "decoy") {
      return {
        role: "imposter",
        text: this.round.decoy,
        category: this.round.categoryName,
        mode: "decoy",
      };
    }
    return {
      role: "imposter",
      text: "YOU ARE THE IMPOSTER",
      category: this.round.categoryName,
      mode: "label",
    };
  }

  view(playerId) {
    const you = this.player(playerId);
    const isHost = Boolean(you?.isHost);
    const categories =
      isHost && this.phase === "lobby"
        ? this.categories.map((category) => ({
            id: category.id,
            name: category.name,
            builtin: category.builtin,
            words: category.words.map((item) => ({ ...item })),
          }))
        : this.categories.map((category) => ({
            id: category.id,
            name: category.name,
            builtin: category.builtin,
            wordCount: category.words.length,
          }));

    const payload = {
      code: this.code,
      joinUrl: `${this.origin}/?room=${this.code}`,
      phase: this.phase,
      serverNow: Date.now(),
      roundNumber: this.roundNumber,
      settings: { ...this.settings },
      minPlayers: this.settings.imposterCount + 2,
      categories,
      players: this.players.map((person) => ({
        id: person.id,
        name: person.name,
        score: person.score,
        connected: person.connected,
        isHost: person.isHost,
      })),
      you: you
        ? {
            id: you.id,
            name: you.name,
            isHost: you.isHost,
            token: you.token,
            score: you.score,
            card: this.cardFor(you.id),
            ready: Boolean(this.round?.ready?.[you.id]),
            vote: this.phase === "voting" ? this.round?.votes?.[you.id] || null : null,
            sittingOut: Boolean(
              this.round && !this.round.participantIds.includes(you.id)
            ),
            canGuess: Boolean(
              this.phase === "guess" && this.round?.tally?.caughtId === you.id
            ),
          }
        : null,
      leaderboard: rankPlayers(this.players),
    };

    if (this.round && this.phase !== "lobby") {
      const ids = this.round.participantIds;
      const clueRound = Math.floor(this.round.turnsTaken / ids.length) + 1;
      const speakerId = this.phase === "clues" ? this.currentSpeakerId() : null;
      payload.order = ids.map((id) => {
        const person = this.player(id);
        return {
          id,
          name: person?.name || "Player",
          connected: Boolean(person?.connected),
          current: id === speakerId,
        };
      });
      payload.clues =
        this.phase === "clues"
          ? {
              round: Math.min(clueRound, this.settings.clueRounds),
              totalRounds: this.settings.clueRounds,
              speakerId,
              speakerName: this.player(speakerId)?.name || "Player",
              yourTurn: speakerId === playerId,
              said: this.round.turnsTaken,
              totalTurns: this.settings.clueRounds * ids.length,
            }
          : null;
      payload.discussion =
        this.phase === "discussion"
          ? { endsAt: this.round.endsAt, seconds: this.settings.discussionSeconds }
          : null;
      if (this.phase === "voting") {
        const needed = this.connectedParticipants();
        payload.voting = {
          votedIds: Object.keys(this.round.votes),
          waitingNames: needed
            .filter((id) => !this.round.votes[id])
            .map((id) => this.player(id)?.name || "Player"),
        };
      }
      if (this.phase === "guess") {
        const caught = this.player(this.round.tally.caughtId);
        payload.guess = {
          caughtId: this.round.tally.caughtId,
          caughtName: caught?.name || "The imposter",
          yourTurn: this.round.tally.caughtId === playerId,
        };
      }
      payload.ready = {
        done: ids.filter((id) => this.round.ready[id]).length,
        total: this.connectedParticipants().length,
      };
      if (this.round.published && ["results", "podium"].includes(this.phase)) {
        payload.result = this.round.published;
      }
    }

    if (this.phase === "podium") {
      payload.podium = rankPlayers(this.players);
      if (this.round?.published) payload.result = this.round.published;
    }

    return payload;
  }
}

class RoomStore {
  constructor() {
    this.rooms = new Map();
  }

  create(origin) {
    if (this.rooms.size > 1000) {
      throw new Error("The server is full of rooms. Try again shortly.");
    }
    const code = makeCode(this.rooms);
    const room = new Room(code, origin);
    this.rooms.set(code, room);
    return room;
  }

  get(code) {
    if (!code) return null;
    return this.rooms.get(String(code).toUpperCase()) || null;
  }

  sweep(maxAgeMs) {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (room.emptySince && now - room.emptySince > maxAgeMs) {
        room.clearTimer();
        this.rooms.delete(code);
      }
    }
  }

  clearAllTimers() {
    for (const room of this.rooms.values()) room.clearTimer();
  }
}

module.exports = { Room, RoomStore, cleanName, normalize };
