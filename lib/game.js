"use strict";

/**
 * Scoring (also documented in the lobby and README):
 *
 * Each player votes for one other player. The player with strictly the most
 * votes is "voted out". If two or more players share the highest total, it is
 * a tie and every imposter escapes.
 *
 * - Crew member: +2 if an imposter is voted out, otherwise +0.
 * - Imposter who is not voted out: +3. With two imposters, the one who was
 *   not voted out always gets +3, because only one person is voted out.
 * - Imposter who is voted out: +3 if their guess matches the secret word
 *   (case and extra whitespace ignored), otherwise +0.
 * - Voting out a crew member, or a tie: every imposter gets +3 and crew get 0.
 *   There are no negative scores.
 */

function normalize(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function sameWord(guess, secret) {
  const left = normalize(guess);
  const right = normalize(secret);
  return left.length > 0 && left === right;
}

function scoreRound({ playerIds, imposterIds, votes, guessCorrect }) {
  const counts = new Map(playerIds.map((id) => [id, 0]));
  for (const voterId of playerIds) {
    const targetId = votes[voterId];
    if (!targetId || targetId === voterId || !counts.has(targetId)) continue;
    counts.set(targetId, counts.get(targetId) + 1);
  }

  let max = 0;
  for (const count of counts.values()) max = Math.max(max, count);
  const leaders = playerIds.filter((id) => counts.get(id) === max);
  const tie = leaders.length !== 1;
  const eliminatedId = tie ? null : leaders[0];
  const caught = Boolean(eliminatedId && imposterIds.includes(eliminatedId));
  const imposters = new Set(imposterIds);
  const deltas = {};
  for (const id of playerIds) deltas[id] = 0;

  if (!caught) {
    for (const id of imposterIds) deltas[id] += 3;
  } else {
    for (const id of playerIds) {
      if (!imposters.has(id)) deltas[id] += 2;
    }
    for (const id of imposterIds) {
      if (id === eliminatedId) {
        if (guessCorrect) deltas[id] += 3;
      } else {
        deltas[id] += 3;
      }
    }
  }

  return {
    counts: Object.fromEntries(counts),
    leaders,
    tie,
    eliminatedId,
    caught,
    caughtId: caught ? eliminatedId : null,
    guessCorrect: caught ? Boolean(guessCorrect) : false,
    deltas,
  };
}

/** Competition ranking: tied scores share a place, and the next place is skipped. */
function rankPlayers(players) {
  const sorted = [...players].sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name, "en")
  );
  let place = 1;
  return sorted.map((player, index) => {
    if (index > 0 && player.score < sorted[index - 1].score) place = index + 1;
    return {
      id: player.id,
      name: player.name,
      score: player.score,
      place,
      connected: player.connected,
    };
  });
}

module.exports = { normalize, sameWord, scoreRound, rankPlayers };
