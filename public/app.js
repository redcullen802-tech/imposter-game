(function () {
  const STORAGE_KEY = "imposter-party";
  const app = document.getElementById("app");
  const sounds = window.gameSounds;
  const socket = io({ reconnection: true, reconnectionDelay: 400, reconnectionDelayMax: 4000 });

  const ui = {
    panel: "home",
    error: "",
    info: "",
    board: false,
    editor: false,
    holding: false,
    editing: null,
    online: false,
    standDown: false,
  };

  let state = null;
  let clockOffset = 0;
  let queued = false;
  let lastTickSecond = null;

  const params = new URLSearchParams(location.search);
  const urlRoom = cleanCode(params.get("room") || "");
  if (urlRoom) {
    ui.panel = "join";
    ui.code = urlRoom;
  }

  function cleanCode(value) {
    return String(value || "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 4);
  }

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  }

  function loadSaved() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    } catch (error) {
      return null;
    }
  }

  function saveSession(next) {
    if (!next?.code || !next.you?.token) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ code: next.code, name: next.you.name, token: next.you.token })
    );
  }

  function clearSession() {
    localStorage.removeItem(STORAGE_KEY);
  }

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (error) {
      /* some browsers block vibration */
    }
  }

  function now() {
    return Date.now() + clockOffset;
  }

  function send(event, data) {
    sounds.unlock();
    return new Promise((resolve) => {
      socket.emit(event, data || {}, (res) => {
        if (!res?.ok) {
          ui.error = res?.error || "Something went wrong.";
          paint();
        } else {
          ui.error = "";
          if (res.state) applyState(res.state);
        }
        resolve(res);
      });
    });
  }

  function cue(prev, next) {
    if (!next) return;
    if ((prev?.players?.length || 0) < (next.players?.length || 0) && next.phase === "lobby") {
      sounds.join();
    }
    if (prev?.phase !== next.phase) {
      if (next.phase === "cards") sounds.start();
      if (next.phase === "results") {
        if (next.result?.guess?.correct) sounds.correct();
        else if (next.result?.guess) sounds.wrong();
        else sounds.reveal();
        vibrate([40, 50, 90]);
      }
      if (next.phase === "podium") {
        sounds.podium();
        vibrate([30, 40, 30, 40, 140]);
      }
    }
    if (next.phase === "clues" && next.clues?.yourTurn && !prev?.clues?.yourTurn) {
      sounds.yourTurn();
      vibrate(30);
    }
  }

  function applyState(next) {
    if (!next) return;
    const prev = state;
    state = next;
    if (typeof next.serverNow === "number") clockOffset = next.serverNow - Date.now();
    saveSession(next);
    if (prev?.phase !== next.phase) {
      ui.holding = false;
      ui.editing = null;
      if (next.phase !== "lobby") ui.editor = false;
    }
    cue(prev, next);
    const active = document.activeElement;
    if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)) {
      queued = true;
      return;
    }
    queued = false;
    paint();
  }

  function banner() {
    const bits = [];
    if (!ui.online && state) bits.push(`<div class="banner">Reconnecting… keep this page open.</div>`);
    if (ui.error) bits.push(`<div class="banner">${esc(ui.error)}</div>`);
    else if (ui.info) bits.push(`<div class="banner good">${esc(ui.info)}</div>`);
    return bits.join("");
  }

  function header(showScores) {
    return `<div class="brand">
      <h1>IMPOSTER</h1>
      ${
        showScores
          ? `<button class="icon-btn" data-action="open-board" type="button">Scores</button>`
          : ""
      }
    </div>`;
  }

  function screenHome() {
    return `<section data-screen="home">
      ${header(false)}
      ${banner()}
      <h2 class="screen-title">Who is blagging it?</h2>
      <p class="lede">A word game for the welfare cabin. One phone each. One of you does not know the word.</p>
      <div class="stack">
        <button class="btn" data-action="go-host" type="button">Host a game</button>
        <button class="btn secondary" data-action="go-code" type="button">Join with a code</button>
      </div>
    </section>`;
  }

  function screenHostName() {
    return `<section data-screen="host-name">
      ${header(false)}
      ${banner()}
      <h2 class="screen-title">Your name</h2>
      <p class="lede">You will be the host. You start the rounds and hold up the QR code.</p>
      <div class="stack">
        <label class="field">Name
          <input id="name-input" data-enter="create-room" maxlength="16" autocomplete="nickname" autocapitalize="words" placeholder="e.g. Alex" />
        </label>
        <button class="btn" data-action="create-room" type="button">Create the room</button>
        <button class="text-btn" data-action="go-home" type="button">Back</button>
      </div>
    </section>`;
  }

  function screenCode() {
    return `<section data-screen="code">
      ${header(false)}
      ${banner()}
      <h2 class="screen-title">Room code</h2>
      <p class="lede">Four letters from the host's screen.</p>
      <div class="stack">
        <input id="code-input" class="code-input" data-enter="to-join" maxlength="4" autocapitalize="characters" autocomplete="off" placeholder="ABCD" />
        <button class="btn" data-action="to-join" type="button">Next</button>
        <button class="text-btn" data-action="go-home" type="button">Back</button>
      </div>
    </section>`;
  }

  function screenJoin() {
    return `<section data-screen="join">
      ${header(false)}
      ${banner()}
      <p class="kicker">Joining room</p>
      <p class="room-code" id="room-code">${esc(ui.code || "")}</p>
      <p class="lede" style="text-align:center">Put your name in, then grab your card. Don't show your phone.</p>
      <div class="stack">
        <label class="field">Your name
          <input id="name-input" data-enter="join-room" maxlength="16" autocomplete="nickname" autocapitalize="words" placeholder="e.g. Sam" />
        </label>
        <button class="btn" data-action="join-room" type="button">Join the room</button>
        <button class="text-btn" data-action="go-code" type="button">Use a different code</button>
      </div>
    </section>`;
  }

  function playerRows(canRemove) {
    return state.players
      .map((person) => {
        const you = person.id === state.you.id ? `<span class="pill">You</span>` : "";
        const host = person.isHost ? `<span class="pill">Host</span>` : "";
        const away = person.connected ? "" : `<span class="pill away">Away</span>`;
        const remove =
          canRemove && person.id !== state.you.id
            ? `<button class="btn small hot" type="button" data-action="remove-player" data-id="${esc(person.id)}">Remove</button>`
            : "";
        return `<div class="player">
          <div class="who"><strong>${esc(person.name)}</strong><span class="badges">${you}${host}${away}<span class="score-chip">${person.score} pts</span></span></div>
          ${remove}
        </div>`;
      })
      .join("");
  }

  function screenLobby() {
    const connected = state.players.filter((person) => person.connected).length;
    const ready = connected >= state.minPlayers;
    const host = state.you.isHost;
    const categoryOptions = [`<option value="random">Random</option>`]
      .concat(
        state.categories.map(
          (category) =>
            `<option value="${esc(category.id)}" ${
              state.settings.categoryId === category.id ? "selected" : ""
            }>${esc(category.name)}</option>`
        )
      )
      .join("");
    return `<section data-screen="lobby">
      ${header(true)}
      ${banner()}
      <p class="kicker">Room code</p>
      <p class="room-code" id="room-code">${esc(state.code)}</p>
      ${
        host
          ? `<div class="qr-wrap">
              <img id="qr" alt="QR code that joins this room" width="220" height="220" src="/api/rooms/${esc(
                state.code
              )}/qr" />
              <p class="join-url">${esc(state.joinUrl)}</p>
              <button class="btn small secondary" type="button" data-action="copy-link">Copy join link</button>
            </div>`
          : `<p class="lede" style="text-align:center">Waiting for ${esc(
              state.players.find((person) => person.isHost)?.name || "the host"
            )} to start.</p>`
      }
      <section class="panel">
        <h2>In the room</h2>
        ${playerRows(host)}
      </section>
      ${
        host
          ? `<div class="stack" style="margin-top:10px">
              <button class="btn" type="button" data-action="start" ${ready ? "" : "disabled"}>
                ${ready ? "Start the round" : `Need ${state.minPlayers} players (you have ${connected})`}
              </button>
              <button class="btn secondary" type="button" data-action="open-editor">Edit categories and words</button>
            </div>
            <section class="panel" style="margin-top:10px">
              <h2>Settings</h2>
              <div class="setting"><span>Category</span>
                <select data-setting="categoryId">${categoryOptions}</select>
              </div>
              <div class="setting"><span>Imposters</span>
                <div class="choice-row">
                  <button type="button" class="choice" data-action="set-imposters" data-value="1" aria-pressed="${
                    state.settings.imposterCount === 1
                  }">1 imposter</button>
                  <button type="button" class="choice" data-action="set-imposters" data-value="2" aria-pressed="${
                    state.settings.imposterCount === 2
                  }">2 imposters</button>
                </div>
              </div>
              <div class="setting"><span>Clue rounds</span>
                <div class="stepper">
                  <button class="btn small secondary" type="button" data-action="clue-dec">−</button>
                  <strong>${state.settings.clueRounds}</strong>
                  <button class="btn small secondary" type="button" data-action="clue-inc">+</button>
                </div>
              </div>
              <div class="setting"><span>Discussion timer</span>
                <div class="stepper">
                  <button class="btn small secondary" type="button" data-action="timer-dec">−</button>
                  <strong>${state.settings.discussionSeconds}s</strong>
                  <button class="btn small secondary" type="button" data-action="timer-inc">+</button>
                </div>
              </div>
              <div class="setting"><span>What the imposter sees</span>
                <div class="choice-row">
                  <button type="button" class="choice" data-action="set-sees" data-value="label" aria-pressed="${
                    state.settings.imposterSees === "label"
                  }">IMPOSTER</button>
                  <button type="button" class="choice" data-action="set-sees" data-value="decoy" aria-pressed="${
                    state.settings.imposterSees === "decoy"
                  }">A decoy word</button>
                </div>
              </div>
            </section>`
          : ""
      }
      <details class="rules panel" style="margin-top:10px">
        <summary>How scoring works</summary>
        <p>Crew all see the same secret word. Imposters see either IMPOSTER plus the category, or a related decoy word.</p>
        <p>Clues go clockwise in join order. Say one word out loud. The starting seat moves on one place each round.</p>
        <p>Then you talk, then everyone votes for one other person. You cannot vote for yourself. Votes stay hidden until everyone still connected has voted.</p>
        <p>A tie, or voting out a crew member, means the imposters get away. Each imposter scores 3. Crew score 0.</p>
        <p>If the person with the most votes is an imposter, they are caught and guess the word. A correct guess scores them 3. A wrong guess scores 0. Every crew member scores 2.</p>
        <p>With 2 imposters you only vote one person out. The other imposter is not caught and still scores 3. Crew still score 2 if you caught one.</p>
      </details>
      <button class="text-btn" type="button" data-action="leave" style="margin-top:8px">Leave room</button>
    </section>`;
  }

  function screenCard() {
    const card = state.you.card;
    const sitting = state.you.sittingOut;
    return `<section data-screen="card">
      ${header(true)}
      ${banner()}
      <p class="kicker">Round ${state.roundNumber}</p>
      <h2 class="screen-title">Look once.</h2>
      ${
        sitting
          ? `<p class="lede">You joined after this round started. You'll be in the next one.</p>`
          : `<div id="hold-card" class="hold-card" role="button" tabindex="0" aria-label="Hold to see your secret">
              <div class="category">${esc(card?.category || "")}</div>
              <div class="secret">HOLD TO REVEAL</div>
              <div class="hint">Only you should see this. Let go to hide it.</div>
            </div>
            <p class="kicker" style="margin-top:10px">${state.ready?.done || 0} of ${
              state.ready?.total || 0
            } have looked</p>`
      }
      <div class="stack" style="margin-top:12px">
        ${
          !sitting
            ? `<button class="btn teal" type="button" data-action="ready" ${
                state.you.ready ? "disabled" : ""
              }>${state.you.ready ? "Waiting for the others…" : "I've seen my word"}</button>`
            : ""
        }
        ${
          state.you.isHost
            ? `<button class="btn secondary" type="button" data-action="start-clues">Start the clues</button>`
            : ""
        }
      </div>
    </section>`;
  }

  function screenClues() {
    const clues = state.clues;
    const mine = clues.yourTurn;
    return `<section data-screen="clues">
      ${header(true)}
      ${banner()}
      <p class="kicker">Clue round ${clues.round} of ${clues.totalRounds}</p>
      <h2 class="turn-name">${mine ? "Your turn" : esc(clues.speakerName)}</h2>
      <p class="lede">${
        mine
          ? "Say ONE word out loud. Don't be too obvious, and don't say nothing."
          : `Waiting for ${esc(clues.speakerName)} to say one word.`
      }</p>
      <ol class="order">
        ${state.order
          .map(
            (person, index) =>
              `<li class="${person.current ? "current" : ""}"><span>${index + 1}. ${esc(
                person.name
              )}</span><span>${person.connected ? "" : "away"}</span></li>`
          )
          .join("")}
      </ol>
      <div class="stack" style="margin-top:12px">
        ${
          mine || state.you.isHost
            ? `<button class="btn teal" type="button" data-action="next-clue">${
                mine ? "I've said it" : `Skip ${esc(clues.speakerName)}`
              }</button>`
            : ""
        }
      </div>
    </section>`;
  }

  function secondsLeft() {
    if (!state?.discussion?.endsAt) return 0;
    return Math.max(0, Math.ceil((state.discussion.endsAt - now()) / 1000));
  }

  function screenDiscussion() {
    const secs = secondsLeft();
    return `<section data-screen="discussion">
      ${header(true)}
      ${banner()}
      <p class="kicker">Talk it out</p>
      <div id="timer-value" class="timer ${secs <= 10 ? "urgent" : ""}">${secs}</div>
      <p class="lede" style="text-align:center">Who sounded unsure? The vote opens when this hits zero.</p>
      ${
        state.you.isHost
          ? `<button class="btn secondary" type="button" data-action="skip-timer">Skip to the vote</button>`
          : ""
      }
    </section>`;
  }

  function screenVote() {
    if (state.you.sittingOut) {
      return `<section data-screen="voting">${header(true)}${banner()}
        <h2 class="screen-title">Voting</h2>
        <p class="lede">You're sitting this round out.</p></section>`;
    }
    const options = state.order.filter((person) => person.id !== state.you.id);
    return `<section data-screen="voting">
      ${header(true)}
      ${banner()}
      <p class="kicker">Secret vote</p>
      <h2 class="screen-title">Who is the imposter?</h2>
      <p class="lede">You can't vote for yourself. Nobody sees the votes until everyone has locked one in.</p>
      <div class="stack">
        ${options
          .map(
            (person) =>
              `<button class="btn vote-btn ${
                state.you.vote === person.id ? "chosen" : ""
              }" type="button" data-action="pick" data-id="${esc(person.id)}">
                <span>${esc(person.name)}</span><span>${
                state.you.vote === person.id ? "Your vote" : ""
              }</span>
              </button>`
          )
          .join("")}
      </div>
      <p class="lede" style="margin-top:12px">${
        state.voting.waitingNames.length
          ? `Still voting: ${esc(state.voting.waitingNames.join(", "))}`
          : "Waiting for the reveal…"
      }</p>
    </section>`;
  }

  function screenGuess() {
    const mine = state.guess.yourTurn;
    return `<section data-screen="guess">
      ${header(true)}
      ${banner()}
      <p class="kicker">One chance</p>
      <h2 class="screen-title">${mine ? "Guess the word" : esc(state.guess.caughtName)}</h2>
      <p class="lede">${
        mine
          ? "You've been voted out. Type the secret word. Capital letters and extra spaces don't matter."
          : `${esc(state.guess.caughtName)} is guessing the secret word.`
      }</p>
      ${
        mine
          ? `<div class="stack">
              <input id="guess-input" type="text" maxlength="60" autocomplete="off" autocapitalize="off" placeholder="Your guess" data-enter="submit-guess" />
              <button class="btn" type="button" data-action="submit-guess">Submit guess</button>
            </div>`
          : ""
      }
      ${
        state.you.isHost
          ? `<button class="text-btn" type="button" data-action="skip-guess">Move on without a guess</button>`
          : ""
      }
    </section>`;
  }

  function screenResults() {
    const result = state.result;
    let headline = "GOT AWAY";
    let klass = "away";
    let detail = "The imposter was not voted out.";
    if (result.tie) {
      headline = "IT'S A TIE";
      detail = "A tie means the imposter escapes.";
    } else if (result.caught) {
      headline = "CAUGHT";
      klass = "caught";
      detail = `${result.caught.name} was the imposter.`;
    } else if (result.eliminated) {
      headline = "WRONG PERSON";
      detail = `${result.eliminated.name} is crew. The imposter gets away.`;
    }
    const imposterLine = result.imposters
      .map((person) => `${person.name}${result.caught?.id === person.id ? " (caught)" : ""}`)
      .join(", ");
    let guessLine = "";
    if (result.guess?.skipped) guessLine = "No guess was made.";
    else if (result.guess) {
      guessLine = result.guess.correct
        ? `Guessed “${result.guess.text}” — spot on.`
        : `Guessed “${result.guess.text}” — not the word.`;
    }
    const scores = Object.fromEntries(state.players.map((person) => [person.id, person.score]));
    return `<section data-screen="results">
      ${header(true)}
      ${banner()}
      <p class="outcome ${klass}">${headline}</p>
      <p class="lede">${esc(detail)}</p>
      <p class="kicker">The word was</p>
      <p class="word-reveal">${esc(result.word)}</p>
      <p class="lede">${esc(result.categoryName)}. Imposter${result.imposters.length > 1 ? "s" : ""}: ${esc(
        imposterLine
      )}.${
        state.settings.imposterSees === "decoy" && result.decoy
          ? ` Decoy: ${esc(result.decoy)}.`
          : ""
      }</p>
      ${guessLine ? `<p class="lede">${esc(guessLine)}</p>` : ""}
      <section class="panel">
        <h2>Votes</h2>
        ${result.votes
          .map(
            (vote) =>
              `<div class="vote-line"><span>${esc(vote.voterName)}</span><span>→ ${esc(
                vote.targetName
              )}</span></div>`
          )
          .join("")}
      </section>
      <section class="panel" style="margin-top:10px">
        <h2>This round</h2>
        ${result.deltas
          .map((row) => {
            const total = scores[row.id];
            const mark = row.delta > 0 ? `+${row.delta}` : "0";
            return `<div class="delta-line"><span>${esc(row.name)}</span><span class="${
              row.delta > 0 ? "plus" : "zero"
            }">${mark}${total != null ? ` → ${total}` : ""}</span></div>`;
          })
          .join("")}
      </section>
      <div class="stack" style="margin-top:12px">
        ${
          state.you.isHost
            ? `<button class="btn" type="button" data-action="next-round">Next round</button>
               <button class="btn hot" type="button" data-action="end-game">End game</button>`
            : `<p class="lede" style="text-align:center">Waiting for the host to start the next round.</p>`
        }
      </div>
    </section>`;
  }

  function screenBoard() {
    return `<section data-screen="leaderboard">
      ${header(false)}
      ${banner()}
      <h2 class="screen-title">Scores</h2>
      ${state.leaderboard
        .map(
          (person) =>
            `<div class="board-row"><span><strong>${esc(person.name)}</strong> · ${ordinal(
              person.place
            )}</span><b>${person.score}</b></div>`
        )
        .join("")}
      ${
        state.you.isHost && state.roundNumber > 0 && state.phase !== "podium"
          ? `<button class="btn hot" type="button" data-action="end-game">End game</button>`
          : ""
      }
      <button class="btn secondary" type="button" data-action="close-board" style="margin-top:8px">Back to the game</button>
    </section>`;
  }

  function screenPodium() {
    const groups = { 1: [], 2: [], 3: [] };
    const rest = [];
    for (const person of state.podium) {
      if (person.place <= 3) groups[person.place].push(person);
      else rest.push(person);
    }
    const card = (place, people) => {
      if (!people.length) return "";
      return `<article class="podium-card p${place}">
        <div class="place-label">${ordinal(place)}</div>
        ${people
          .map(
            (person) =>
              `<div class="podium-person"><strong>${esc(person.name)}</strong><b>${person.score}</b></div>`
          )
          .join("")}
      </article>`;
    };
    return `<section data-screen="podium">
      ${header(true)}
      ${banner()}
      <p class="kicker">Final scores</p>
      <h2 class="screen-title">Podium</h2>
      ${card(1, groups[1])}
      ${card(2, groups[2])}
      ${card(3, groups[3])}
      ${
        rest.length
          ? rest
              .map(
                (person) =>
                  `<div class="board-row"><span>${ordinal(person.place)} ${esc(
                    person.name
                  )}</span><b>${person.score}</b></div>`
              )
              .join("")
          : ""
      }
      ${
        state.result
          ? `<p class="lede">Last word: ${esc(state.result.word)}. Imposter: ${esc(
              state.result.imposters.map((person) => person.name).join(", ")
            )}.</p>`
          : ""
      }
      ${
        state.you.isHost
          ? `<button class="btn" type="button" data-action="play-again">Play again</button>`
          : `<p class="lede">Ask the host if you want another game.</p>`
      }
      <button class="text-btn" type="button" data-action="leave">Leave room</button>
    </section>`;
  }

  function ordinal(place) {
    if (place === 1) return "1st";
    if (place === 2) return "2nd";
    if (place === 3) return "3rd";
    return `${place}th`;
  }

  function screenEditor() {
    const blocks = state.categories
      .map((category) => {
        const words = (category.words || [])
          .map((word, index) => {
            const editing =
              ui.editing &&
              ui.editing.categoryId === category.id &&
              ui.editing.index === index;
            if (editing) {
              return `<div class="word-row editing">
                <input name="word" value="${esc(word.word)}" />
                <input name="decoy" value="${esc(word.decoy)}" />
                <button class="btn small" type="button" data-action="save-word" data-category="${esc(
                  category.id
                )}" data-index="${index}">Save</button>
              </div>`;
            }
            return `<div class="word-row">
              <div class="pair"><b>${esc(word.word)}</b><span>${esc(word.decoy)}</span></div>
              <button class="text-btn" type="button" data-action="edit-word" data-category="${esc(
                category.id
              )}" data-index="${index}">Edit</button>
              <button class="text-btn" type="button" data-action="delete-word" data-category="${esc(
                category.id
              )}" data-index="${index}">Delete</button>
            </div>`;
          })
          .join("");
        return `<section class="panel editor-block" data-category="${esc(category.id)}">
          <h2>${esc(category.name)}</h2>
          ${words || `<p class="lede">No words yet. Add a secret word and a related decoy.</p>`}
          <div class="stack" data-add-for="${esc(category.id)}">
            <input name="word" placeholder="New secret word" maxlength="40" />
            <input name="decoy" placeholder="Related decoy word" maxlength="40" />
            <button class="btn small teal" type="button" data-action="add-word" data-category="${esc(
              category.id
            )}">Add word</button>
          </div>
          <div class="choice-row">
            ${
              category.builtin
                ? `<button class="text-btn" type="button" data-action="reset-category" data-category="${esc(
                    category.id
                  )}">Reset list</button>`
                : `<button class="text-btn" type="button" data-action="delete-category" data-category="${esc(
                    category.id
                  )}">Delete category</button>`
            }
            <button class="text-btn" type="button" data-action="rename-category" data-category="${esc(
              category.id
            )}" data-name="${esc(category.name)}">Rename</button>
          </div>
        </section>`;
      })
      .join("");
    return `<section data-screen="editor">
      ${header(false)}
      ${banner()}
      <h2 class="screen-title">Words</h2>
      <p class="lede">Every word needs a decoy: a related word the imposter can be shown. Changes stay in this room only.</p>
      <div class="stack panel" style="margin-bottom:12px">
        <input id="new-category" placeholder="New category name" maxlength="32" />
        <button class="btn" type="button" data-action="add-category">Add category</button>
      </div>
      ${blocks}
      <button class="btn secondary" type="button" data-action="close-editor">Done</button>
    </section>`;
  }

  function paint() {
    ui.holding = false;
    let html = "";
    if (!state || ui.standDown) {
      if (ui.panel === "host-name") html = screenHostName();
      else if (ui.panel === "code") html = screenCode();
      else if (ui.panel === "join") html = screenJoin();
      else html = screenHome();
    } else if (ui.editor && state.phase === "lobby" && state.you.isHost) {
      html = screenEditor();
    } else if (ui.board && state.phase !== "podium") {
      html = screenBoard();
    } else if (state.phase === "lobby") html = screenLobby();
    else if (state.phase === "cards") html = screenCard();
    else if (state.phase === "clues") html = screenClues();
    else if (state.phase === "discussion") html = screenDiscussion();
    else if (state.phase === "voting") html = screenVote();
    else if (state.phase === "guess") html = screenGuess();
    else if (state.phase === "results") html = screenResults();
    else if (state.phase === "podium") html = screenPodium();
    else html = screenHome();
    app.innerHTML = html;
  }

  function reveal(on) {
    const card = document.getElementById("hold-card");
    if (!card || !state?.you?.card) return;
    ui.holding = on;
    card.classList.toggle("revealed", on);
    card.classList.toggle("crew", on && state.you.card.role === "crew");
    card.classList.toggle("imposter", on && state.you.card.role === "imposter");
    card.querySelector(".secret").textContent = on ? state.you.card.text : "HOLD TO REVEAL";
    card.querySelector(".hint").textContent = on
      ? state.you.card.role === "imposter"
        ? state.you.card.mode === "decoy"
          ? "Related word. Yours may not match the room."
          : "Blend in. You do not have the word."
        : "This is the secret word. Let go to hide it."
      : "Only you should see this. Let go to hide it.";
    if (on && state.you.card.role === "imposter") vibrate([18, 24, 18]);
  }

  document.body.addEventListener("pointerdown", (event) => {
    sounds.unlock();
    const card = event.target.closest ? event.target.closest("#hold-card") : null;
    if (!card) return;
    event.preventDefault();
    try {
      card.setPointerCapture(event.pointerId);
    } catch (error) {
      /* pointer capture needs a real pointer */
    }
    reveal(true);
  });

  document.body.addEventListener("pointerup", () => reveal(false));
  document.body.addEventListener("pointercancel", () => reveal(false));
  document.body.addEventListener("lostpointercapture", (event) => {
    if (event.target?.id === "hold-card") reveal(false);
  });
  document.body.addEventListener("keydown", (event) => {
    if ((event.key === " " || event.key === "Enter") && event.target.id === "hold-card") {
      event.preventDefault();
      reveal(true);
    }
    if (event.key === "Enter" && event.target.dataset.enter) {
      event.preventDefault();
      document.querySelector(`[data-action="${event.target.dataset.enter}"]`)?.click();
    }
  });
  document.body.addEventListener("keyup", (event) => {
    if (event.target.id === "hold-card") reveal(false);
  });

  document.body.addEventListener(
    "focusout",
    () => {
      if (!queued) return;
      setTimeout(() => {
        if (queued) {
          queued = false;
          paint();
        }
      }, 0);
    },
    true
  );

  document.body.addEventListener("click", async (event) => {
    const button = event.target.closest ? event.target.closest("[data-action]") : null;
    if (!button) return;
    const action = button.dataset.action;
    sounds.unlock();
    ui.info = "";

    if (action === "go-home") {
      ui.panel = "home";
      ui.standDown = false;
      ui.error = "";
      paint();
      return;
    }
    if (action === "go-host") {
      ui.panel = "host-name";
      ui.error = "";
      paint();
      return;
    }
    if (action === "go-code") {
      ui.panel = "code";
      ui.error = "";
      paint();
      return;
    }
    if (action === "to-join") {
      const code = cleanCode(document.getElementById("code-input")?.value);
      if (code.length !== 4) {
        ui.error = "Enter the four-letter code.";
        paint();
        return;
      }
      ui.code = code;
      ui.panel = "join";
      ui.error = "";
      paint();
      return;
    }
    if (action === "create-room") {
      const name = document.getElementById("name-input")?.value || "";
      ui.standDown = false;
      const res = await send("createRoom", { name });
      if (!res?.ok) return;
      return;
    }
    if (action === "join-room") {
      const name = document.getElementById("name-input")?.value || "";
      const code = cleanCode(ui.code || "");
      ui.standDown = false;
      await send("joinRoom", { code, name });
      return;
    }
    if (action === "copy-link") {
      try {
        await navigator.clipboard.writeText(state.joinUrl);
        ui.info = "Join link copied.";
      } catch (error) {
        ui.info = state.joinUrl;
      }
      paint();
      return;
    }
    if (action === "open-board") {
      ui.board = true;
      paint();
      return;
    }
    if (action === "close-board") {
      ui.board = false;
      paint();
      return;
    }
    if (action === "open-editor") {
      ui.editor = true;
      paint();
      return;
    }
    if (action === "close-editor") {
      ui.editor = false;
      ui.editing = null;
      paint();
      return;
    }
    if (action === "set-imposters") {
      await send("updateSettings", { imposterCount: Number(button.dataset.value) });
      return;
    }
    if (action === "set-sees") {
      await send("updateSettings", { imposterSees: button.dataset.value });
      return;
    }
    if (action === "clue-dec" || action === "clue-inc") {
      const delta = action === "clue-inc" ? 1 : -1;
      const next = Math.min(5, Math.max(1, state.settings.clueRounds + delta));
      await send("updateSettings", { clueRounds: next });
      return;
    }
    if (action === "timer-dec" || action === "timer-inc") {
      const steps = [15, 30, 45, 60, 90, 120, 180];
      let index = steps.indexOf(state.settings.discussionSeconds);
      if (index < 0) {
        index = steps.findIndex((step) => step >= state.settings.discussionSeconds);
        if (index < 0) index = steps.length - 1;
      }
      const delta = action === "timer-inc" ? 1 : -1;
      const next = steps[Math.min(steps.length - 1, Math.max(0, index + delta))];
      await send("updateSettings", { discussionSeconds: next });
      return;
    }
    if (action === "remove-player") {
      await send("removePlayer", { playerId: button.dataset.id });
      return;
    }
    if (action === "start") return send("startGame");
    if (action === "ready") return send("readyUp");
    if (action === "start-clues") return send("startClues");
    if (action === "next-clue") return send("nextClue");
    if (action === "skip-timer") return send("skipDiscussion");
    if (action === "pick") return send("castVote", { targetId: button.dataset.id });
    if (action === "submit-guess") {
      return send("submitGuess", { text: document.getElementById("guess-input")?.value || "" });
    }
    if (action === "skip-guess") return send("skipGuess");
    if (action === "next-round") return send("nextRound");
    if (action === "end-game") return send("endGame");
    if (action === "play-again") return send("playAgain");
    if (action === "leave") {
      const res = await send("leaveRoom");
      if (res?.ok) {
        clearSession();
        state = null;
        ui.panel = "home";
        ui.board = false;
        ui.editor = false;
        ui.error = "";
        ui.info = "You left the room.";
        paint();
      }
      return;
    }
    if (action === "add-category") {
      const name = document.getElementById("new-category")?.value || "";
      await send("addCategory", { name });
      return;
    }
    if (action === "add-word") {
      const box = button.closest("[data-add-for]");
      await send("addWord", {
        categoryId: button.dataset.category,
        word: box.querySelector('[name="word"]').value,
        decoy: box.querySelector('[name="decoy"]').value,
      });
      return;
    }
    if (action === "edit-word") {
      ui.editing = { categoryId: button.dataset.category, index: Number(button.dataset.index) };
      paint();
      return;
    }
    if (action === "save-word") {
      const row = button.closest(".word-row");
      await send("updateWord", {
        categoryId: button.dataset.category,
        index: Number(button.dataset.index),
        word: row.querySelector('[name="word"]').value,
        decoy: row.querySelector('[name="decoy"]').value,
      });
      ui.editing = null;
      paint();
      return;
    }
    if (action === "delete-word") {
      await send("deleteWord", {
        categoryId: button.dataset.category,
        index: Number(button.dataset.index),
      });
      return;
    }
    if (action === "delete-category") {
      await send("deleteCategory", { categoryId: button.dataset.category });
      return;
    }
    if (action === "reset-category") {
      await send("resetCategory", { categoryId: button.dataset.category });
      return;
    }
    if (action === "rename-category") {
      const name = window.prompt("Category name", button.dataset.name || "");
      if (!name) return;
      await send("renameCategory", { categoryId: button.dataset.category, name });
    }
  });

  document.body.addEventListener("change", (event) => {
    const select = event.target;
    if (select?.dataset?.setting === "categoryId") {
      send("updateSettings", { categoryId: select.value });
    }
  });

  setInterval(() => {
    if (state?.phase !== "discussion") return;
    const el = document.getElementById("timer-value");
    if (!el) return;
    const secs = secondsLeft();
    el.textContent = String(secs);
    el.classList.toggle("urgent", secs <= 10);
    if (secs <= 5 && secs > 0 && secs !== lastTickSecond) {
      lastTickSecond = secs;
      sounds.tick();
    }
    if (secs > 5) lastTickSecond = null;
  }, 200);

  socket.on("connect", () => {
    ui.online = true;
    if (ui.standDown) return;
    const saved = loadSaved();
    if (saved?.token && (!urlRoom || urlRoom === saved.code)) {
      socket.emit(
        "joinRoom",
        { code: saved.code, name: saved.name, token: saved.token },
        (res) => {
          if (!res?.ok) {
            clearSession();
            if (!state) {
              ui.error = res?.error || "That room has ended.";
              if (urlRoom) {
                ui.panel = "join";
                ui.code = urlRoom;
              }
              paint();
            }
          } else if (res.state) applyState(res.state);
        }
      );
    } else if (state) paint();
  });

  socket.on("disconnect", () => {
    ui.online = false;
    if (state) paint();
  });

  socket.on("state", (next) => applyState(next));
  socket.on("problem", (problem) => {
    ui.error = problem?.message || "Something went wrong.";
    paint();
  });
  socket.on("kicked", (payload) => {
    clearSession();
    state = null;
    ui.standDown = false;
    ui.panel = "home";
    ui.board = false;
    ui.editor = false;
    ui.error = payload?.message || "You left the room.";
    paint();
  });
  socket.on("replaced", (payload) => {
    ui.standDown = true;
    state = null;
    ui.error = payload?.message || "This game is open on another screen.";
    paint();
  });

  paint();
})();
