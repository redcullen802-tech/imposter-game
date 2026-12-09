# Imposter

A party word game for people in the same room, each on their own phone. One or two players are the imposter. Everyone else sees the same secret word. You give one-word clues out loud, argue, and vote.

Nobody has to install an app. One person opens the website, taps **Host a game**, and the others join by scanning the QR code or typing the 4-letter room code.

You do not need to know how to program. The steps below use the GitHub and Render websites only.

## Put the game on the internet (free, on Render)

Render is a website that runs the game for you. The free plan is enough for an office game. It does go to sleep when nobody is using it (see the note at the end of these steps).

### 1. Get the files onto your computer

Unzip `imposter-game.zip`. You should see a folder with `package.json`, `server.js`, `render.yaml`, a `public` folder, a `lib` folder and a `test` folder.

Do not upload the zip itself. Do not upload a folder called `node_modules` if you see one.

### 2. Make a free GitHub account

GitHub is just a place to store the files so Render can read them.

1. Go to [https://github.com/signup](https://github.com/signup).
2. Create an account with your email. GitHub will send you a code to prove the email is yours. Enter that code.
3. Sign in at [https://github.com](https://github.com).

### 3. Create an empty project

1. Click the **+** in the top right, then **New repository**.
2. Name it `imposter-game`.
3. Leave it **Public**. There are no passwords in these files.
4. Leave **Add a README** unticked. The zip already has one.
5. Click **Create repository**.

### 4. Upload the files in the browser

GitHub’s own help calls this **Add file → Upload files** ([their guide](https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository)).

1. On the new project page, above the file list, open the **Add file** menu and click **Upload files**. You can also drag files straight onto the page.
2. Open the unzipped game folder on your computer. Select **everything inside it** (not the folder itself): `package.json`, `server.js`, `render.yaml`, `README.md`, `railway.json`, and the folders `public`, `lib` and `test`.
3. Drag that selection onto the GitHub page. Chrome and Edge will keep the folders. `package.json` must end up at the top of the project, not buried inside another folder.
4. You can upload up to 100 files at once. This game is well under that.
5. In the commit message box, type `Add Imposter game`.
6. Choose **Commit directly to the main branch**. Do not put the files on a side branch, or Render will not see them.
7. Press the green button. GitHub labels it **Commit changes** or **Propose changes**, depending on the screen. If it opens a “pull request” page, click **Merge pull request**, then **Confirm merge**, so the files land on `main`.

You should now see `package.json` and `render.yaml` in the file list on `main`.

### 5. Deploy with Render Blueprint

Render’s guide for this is [Blueprints](https://render.com/docs/infrastructure-as-code). A Blueprint is the `render.yaml` file. It tells Render “run this as a free Node website”.

1. Go to [https://dashboard.render.com](https://dashboard.render.com) and sign up. The easiest way is **Sign up with GitHub**, so Render can see the project you just made. Allow access to the `imposter-game` project if it asks.
2. In the dashboard, click **New**, then **Blueprint**.
3. Find `imposter-game` and click **Connect**.
4. Name the Blueprint if it asks (anything is fine, for example `imposter`). Leave the branch as **main**. Leave **Blueprint Path** as `render.yaml`.
5. Check the list. It should show one web service called `imposter-game` on the **Free** plan. The build command is `npm install` and the start command is `npm start`.
6. Click **Deploy Blueprint**. On some screens the button says **Apply**.

Wait until the status is live. The first build often takes a few minutes. Open the web service (not the Blueprint page) and copy the address. It looks like `https://imposter-game.onrender.com`.

If Render says the name `imposter-game` is already used on your account, open `render.yaml` on GitHub (pencil icon), change `name: imposter-game` to something like `name: imposter-game-office`, commit that to `main`, and deploy the Blueprint again.

### If you would rather use “Web Service” than Blueprint

Same Render dashboard:

1. Click **New**, then **Web Service**.
2. Connect the `imposter-game` GitHub project. Branch: **main**.
3. Runtime: **Node**.
4. **Build Command:** `npm install`
5. **Start Command:** `npm start`
6. When it asks for a plan, choose **Free**.
7. Create the service and wait until it is live.

You do not type a port number. Render sets that itself, and the game listens on it.

### The free plan goes to sleep

From Render’s [free plan page](https://render.com/docs/free): a free web service spins down after **15 minutes** with no visitors. The next person to open the link waits while it wakes up. That is often about **50 seconds**, and Render says it can take **about a minute**. You will see a Render loading page. Once it is awake, everyone else can join straight away.

Open the link yourself a minute before you play, so colleagues are not staring at a spinner. A room only exists while the site is awake. If it slept, or Render restarted it, start a new room. Scores from the old room are gone. That is normal for the free plan. Play the game in one sitting.

Free web services also get 750 hours a month per account. One game at lunch will not use that up. Hours only count while the site is awake, not while it is asleep.

## Railway, if you prefer it

Railway also runs the game. It is not a forever-free host. New accounts get a [free trial](https://docs.railway.com/pricing/free-trial): a one-time **$5** credit for **30 days**, then a free plan with **$1** of credit a month. A tiny game may fit in that, but the credit can run out. Render is the better “leave it up and pay nothing” option.

From Railway’s [quick start](https://docs.railway.com/quick-start):

1. Go to [https://railway.com](https://railway.com) and log in with GitHub.
2. Click **New Project**.
3. Choose the **GitHub repo** option and pick `imposter-game`.
4. Click **Deploy Now**. Railway reads `package.json` and runs `npm start`. You do not set a port.
5. When the deploy finishes, open the service **Settings** and click **Generate Domain** (it sits in the service settings, sometimes under Networking). The address ends in `.up.railway.app`.

If a deploy says no start command was found, set the start command to `npm start` in the service settings.

## How to play

You all need internet. You do not need the same Wi-Fi. Mobile data is fine. You do need to be close enough to hear each other, because the clues are spoken, not typed.

1. One person opens the website and taps **Host a game**, then types their name. They are the host for the session. That is just a button in the game, not a computer they have to look after.
2. Their phone shows a 4-letter code and a QR code. Everyone else scans the QR code, or types the code and their name.
3. The host picks a category (or Random), 1 or 2 imposters, how many clue rounds (2 is a good start), the discussion timer (60 seconds is the default), and what the imposter sees.
4. The host taps **Start the round**.
5. Each player **holds** their card to see their secret, then lets go so the person next to them cannot read it. Tap **I've seen my word**.
6. The app shows whose turn it is to say **one word** out loud, going clockwise in the order people joined. The phone does not record the word. Tap **I've said it** (or the host can skip someone whose phone has locked).
7. After the clue rounds, a countdown runs on every phone at once. Talk. The host can skip to the vote if you finish early.
8. Everyone votes on their own phone for who they think the imposter is. You cannot vote for yourself. Votes stay hidden until everyone still connected has voted.
9. If the group catches an imposter, that person gets one guess at the secret word. Capital letters and extra spaces do not matter.
10. The result shows the word, who the imposter was, who voted for whom, and the scores. The host taps **Next round** or **End game**.
11. **End game** shows a podium: 1st, 2nd and 3rd. Tied scores share a place.

**Scores** can be opened any time from the Scores button.

**Phone locked or Safari closed?** Open the same page again on that phone. The game remembers your room and your name on that phone and puts you back with your score. If the whole website was asleep, the room is gone and you start again.

**Host, remove someone** with the Remove button next to their name, in the lobby or between rounds.

**Your own categories:** the host taps **Edit categories and words** in the lobby. Every word needs a decoy, which is a related word (Scaffold / Cherry picker). That only changes the current room.

The built-in lists are Site Life, Office Life, and Commercial and Contracts. A word is not used twice in the same game.

### What the imposter sees

- **IMPOSTER:** their card says YOU ARE THE IMPOSTER, plus the category name as a hint.
- **A decoy word:** their card shows a related word instead, so they have something to bluff with. They are not told that it might be wrong.

### Scoring

- Catch an imposter (one person has strictly the most votes, and they are an imposter): every crew member scores **2**.
- The caught imposter scores **3** only if their guess is the secret word. A wrong guess scores **0**.
- If the vote is a **tie**, the imposters get away. Voting out a crew member also means they get away. Each imposter scores **3**. Crew score **0**.
- There are no minus points.

**Two imposters.** You still vote for one person. Only a single player with the most votes is challenged.

- If that person is an imposter, they are caught and get the one guess. Crew still each score 2 for catching one.
- The other imposter was not voted out, so they score 3 for getting away.
- A tie, including a tie between the two imposters, means both get away and both score 3.

Example. Four players, two imposters. You vote one imposter out and they guess wrong: each crew member gets 2, the caught imposter gets 0, the other imposter gets 3.

## If something goes wrong

- **The first open is slow.** The free site was asleep. Wait about a minute and leave the tab open.
- **“No room with that code.”** The site restarted or slept, or the code was typed wrong. The host starts a new room. Codes skip the letters I and O so they are harder to mix up.
- **Build failed on Render.** Open the deploy log. Build command should be `npm install`, start command `npm start`, branch `main`.
- **The QR code opens on the host’s phone only.** Everyone must scan the code on the screen. The link should start with `https://` and your Render address, not `localhost`.
- **A phone dropped off mid-vote.** Reopen the page on that phone. If they cannot, the vote finishes with the people still connected, so one locked phone does not freeze the table.

## Run it on your own computer (optional)

You can skip this. It is only for trying the game before you upload it.

You need Node.js 20 or newer from [https://nodejs.org](https://nodejs.org). Then, in the unzipped folder:

```bash
npm install
npm test
npm start
```

Open `http://localhost:3000` on your computer. The QR code will point at your computer, so other phones on the same Wi-Fi cannot use it unless you deploy the game. `npm test` pretends to be four phones and plays a full game; you do not need it for a real game night.
