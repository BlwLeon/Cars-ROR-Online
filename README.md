<p align="center">
  <img src="launcher/ui/logo.svg" width="120" alt="Race-O-Rama Online logo">
</p>

<h1 align="center">Race-O-Rama Online</h1>

<p align="center">
  Online multiplayer for <b>Cars Race-O-Rama</b> (Nintendo DS, Europe) – race with up to 4 players over the internet.<br>
  Custom netcode · one-click launcher · bundled melonDS
</p>

<p align="center">
  <a href="README.de.md">🇩🇪 Deutsche Version</a>
</p>

> **Status: beta 9** ([changelog](../../releases)). Everything described here works and has been tested with 4 players on different networks,
> but expect rough edges. Bug reports are very welcome (see [Contributing](#contributing--help-wanted)).
>
> **New in beta 9:** **Time Trial** – a button next to *Join a room* that starts the game offline, straight in the main
> menu, to practice the tracks without a server. Beta 8 added the [self-updating launcher](#updating), beta 7 brought [ranked mode](#ranked-community-discord)
> with the community Discord, and since beta 6 you can play online **without a VPN** – host a room and share a 4-digit room code.

---

## What is this?

Cars Race-O-Rama for the Nintendo DS only has **local wireless** multiplayer: the consoles talk to each other
directly over the DS's own radio protocol. Emulators can imitate that between instances on one PC, but over the
internet it falls apart – the game expects a few milliseconds of latency and disconnects or crawls at 3 FPS.

Race-O-Rama Online replaces the game's wireless layer with **custom netcode** that runs through a small server,
similar in spirit to Wiimmfi or Super Mario Odyssey Online:

* **Virtual wireless layer** – the game's calls into Nintendo's wireless library (host a room, scan, join, send
  data) are redirected to our own code. The game still believes it is talking to other DS consoles nearby.
* **Tiny network stack on the DS side** – our patch brings its own small UDP/IP stack and talks to the server
  through the emulator's Wi-Fi.
* **Server** – keeps rooms (one host + up to 3 players), relays lobby messages *reliably* (acknowledgements,
  resends, out-of-order buffering) and race data with low latency.
* **Lockstep built for the internet** – race data is exchanged in lockstep with a small delay that adapts
  automatically to the ping. Lost packets are re-sent where needed, so races keep running even on bad
  connections. The race start is frame-exact for everyone: all consoles share the game's sync clock, and if one
  emulator stutters (shader compiling, loading), the others wait for it.
* **Opponent prediction** – every console only simulates its own car; the others are drawn from small state
  packets (position, orientation, inputs, track progress …). Instead of showing them where they were a few
  frames ago, the patch extrapolates each opponent to where it is *now* (dead reckoning, like most online racing
  games) and smoothly corrects collisions and wall hits. Results and finish times are not affected.
* **Online lobby without a VPN** – a tiny lobby service hands out room codes and helps two PCs open a direct
  connection through their routers (UDP hole punching, like many games with listen servers). The race data itself
  never goes through the lobby.
* **Comfort patches** – the game can jump straight to *Host* or *Join*, and the unused *Single Card Play*
  (Download Play) button is hidden.

The **launcher** puts it all together: it patches your own copy of the game, sets up melonDS, finds servers and
starts the game with one click.

## Features

* 🏁 **Online races for up to 4 players** – including full Grand Prix, collisions and overtaking
* 🖱️ **One-click play** – *Host a room* or *Join a room*: the game skips the title screen, profile selection and
  menus and lands directly in the lobby
* ⏱️ **Time Trial** – the *Time Trial* button starts the game offline with your online license straight in the main
  menu: practice the tracks, no server needed
* 🌍 **Online rooms without a VPN** – host with *Also offer online* and share the 4-digit room code, or pick a
  public room from the list. No accounts, no port forwarding
* 🔍 **Automatic server search** – servers of your friends appear by themselves: via Tailscale, in your LAN and
  in VPNs like Radmin VPN or ZeroTier
* 🖥️ **Host with one click** – the server runs in the background; its console can be opened inside the launcher
  (or in a separate window) and shows player names instead of IP addresses
* 🏎️ **Opponent prediction** – other cars are shown where they are now, not where they were a few frames ago
  (can be switched off under *Settings → General*)
* 🏆 **Ranked mode** – community ranked races with MMR, ranks and automatic scoring via the
  [ranked Discord](https://discord.gg/J65zgFV8b9) (turn on under *Settings → General → Show ranked features*)
* 🔓 **Everything unlocked online** – a separate online profile (profile slot 3) with all cars and tracks;
  your own story profiles stay untouched
* 📊 **Profile & stats** – races, wins, average place and your most frequent rivals; click a race to see every
  driver with finish time, best lap and lap times
* 🎮 **Keyboard & controller mapping** – with the in-game action names (Accelerate, Brake, Ability, Jump …);
  controllers plugged in later are detected automatically
* 🖼️ **Display settings** – screen layout, OpenGL upscaling up to 8×, fullscreen
* 🌐 **English & German**
* 📦 **Self-contained** – melonDS and all dependencies are included; you only bring your own game

## Requirements

* Windows 10 or 11 (64-bit)
* Your own, legally obtained copy of **Cars Race-O-Rama (Europe)** as a `.nds` file (game code `B6OP`)
* To play with friends: nothing else for **online rooms** (internet connection is enough). Alternatively
  [Tailscale](https://tailscale.com) or another VPN – see [Networking](#networking)

## Installation

1. Download **`RORM-Online-…-windows.zip`** from the [latest release](https://github.com/BlwLeon/Cars-ROR-Online/releases/latest)
   ([all releases](https://github.com/BlwLeon/Cars-ROR-Online/releases)) and unzip it anywhere
   (e.g. `Documents\RORM-Online`).
2. Start **`RORM Online.exe`**.
   * Windows may show *"Windows protected your PC"* because the program is new and not code-signed yet.
     Click *More info → Run anyway*. The program is open source and built automatically from this repository.
3. Choose your language, then **select your own game file** (`.nds`).
   The launcher checks it and creates an online copy in its `user` folder. Your original file is not modified.
4. A short **Getting started** window walks you through the rest: choose your online name (*Profile*), set up
   your controls (*Settings*), connect with your friends (*Server*) and race (*Play*). You can open it again any
   time via *Getting started* at the bottom left.

### Updating

Since beta 8 the launcher checks for a new version on start, shows its release notes and installs it with one click:
it downloads the update, closes, replaces its program files and starts again. Your `user` folder (save, settings,
race history, Discord link) stays untouched, and because the folder stays the same, Windows Firewall keeps its
permission. Turn the check off or run it by hand under *Settings → General*.

Coming from beta 7 or older: unzip the new version into a new folder and copy your `user` folder over.

## Playing

**Everyone in a room needs the same version** of the launcher. Set your driver name under *Profile* first – the
launcher asks for it before the first start.

### Online room (no VPN)

**Host (one player):**
1. *Server* tab → *Host yourself* → keep **Also offer online** checked → **Start server**. If Windows asks about
   the firewall, allow access for *private and public* networks.
2. After a moment the launcher shows your **online room code** (4 digits). Give it to your friends.
   With *Only via code* the room is not shown in the public list.
3. *Play* tab → **Host a room**. The game goes straight to the host screen – open the room.

**Everyone else:**
1. *Server* tab → *Online rooms* → **Refresh** and pick the room, or type the **room code** → **Join**.
2. *Play* tab → **Join a room** and pick the room from the list.

The host should be on a normal home connection (Wi-Fi/cable). Hosting from **mobile data** (phone hotspot)
usually does not work, because mobile networks do not let anyone connect in – joining via mobile data works.

**"No direct connection to the host"?** Most often Windows Firewall blocks the launcher (or, on the host, the
server) – especially after unpacking a new version into a new folder, because Windows remembers the permission per
program path. Allow `RORM Online.exe` and `server\RORM-Server.exe` for private **and** public networks
(*Windows Security → Firewall → Allow an app through firewall*).

### Ranked (community Discord)

Ranked races are run by a community bot in the **[ranked Discord](https://discord.gg/J65zgFV8b9)**:
1. In the launcher: *Settings → General* → **Show ranked features** (the first time it shows a short notice).
2. In Discord type `/link`, then enter the code under *Profile → Discord (ranked)* → **Link**.
3. Join the queue with `/c` (`/ch` if you can host). With four players the bot opens a lobby channel: vote FFA/2v2
   and a track package. The host enters the **ranked code** from the channel under *Host yourself* and starts the
   server; everyone joins the room. Races are scored automatically, and after the event your MMR and rank update.

The bot is open source ([`ranked-bot/`](ranked-bot/), German setup guide) and runs on anything with Node.js.

### Via Tailscale / VPN / LAN

Everyone joins the same tailnet (Tailscale) or VPN network (Radmin VPN, ZeroTier, …), or you are in the same home
network. The host starts the server (*Also offer online* can be unchecked); everyone else uses *Server* →
**Search** and selects the host's server (the dot at the bottom left turns green), then *Play* → **Join a room**.

Then choose the track and go! The host plays on the same PC as the server. The server keeps running while the
launcher is open – closing the launcher stops it (once the game is closed too). The **Console** button next to *You are hosting* shows what the
server is doing.

## Networking

The game itself only needs **outgoing** connections to the server – players never need open ports.
The **server** must be reachable for everyone. There are several ways:

* **Online rooms (default, no setup)** – when hosting with *Also offer online*, the server registers with a small
  lobby service (a Cloudflare Worker, source in [`lobby-worker/`](lobby-worker)). It learns its public address
  via STUN, and when someone joins with the room code, both sides send packets to each other at the same time so
  their routers let the connection through (*UDP hole punching*). The joining launcher then forwards the game's
  traffic directly to the host. The lobby only stores the room name, player count and the host's public address
  while the room is open; no accounts, no game data. Works with most home routers; it fails if one side is behind
  a very strict NAT (e.g. hosting from mobile data, some company networks) – then use Tailscale.
* **Tailscale** – a free VPN that puts your PCs in one private network.
  No router configuration; the launcher finds servers in your tailnet automatically. Great for groups of friends.
* **Other VPNs / LAN (Radmin VPN, ZeroTier, Hamachi, same home network)** – the launcher also searches every
  local network adapter by broadcast. If a server still does not show up, enter the host's VPN IP under
  *Server* → *Enter address*. On Windows, Radmin adapters are often classified as a *public* network, so the
  host must allow the server through the firewall for public networks too.
* **Public IP / port forwarding** – forward UDP port `27015` to the server PC and give others your public address
  (*Server* tab → *Enter address*). Works, but needs router access.

There is no always-on public community server yet – with online rooms every host is their own server.
If you would like to host a **dedicated community server** (any small Linux machine, it is a single Python file),
please open an [issue](../../issues).

### Running a dedicated server

The server is a single Python 3 file without dependencies and runs on Windows, Linux and macOS:

```
python server/server.py            # UDP port 27015
python server/server.py 27016 --name "My Server"
python server/server.py --lobby https://rorm-lobby.jumboschreinerisduenn.workers.dev   # also list it as online room
```

| Option | Meaning |
|---|---|
| `--name` | Name shown in the server search and the room list |
| `--lobby URL` / `--private` | Offer the server as online room (with `--private` only via room code) |
| `--show-ips` | Show IP and MAC addresses in the console (hidden by default; the log file always has them) |
| `--lag MS --jitter MS --loss % --spike N` | Simulate a bad connection for testing |

Every session writes `server_log.txt` (full log for troubleshooting) and `server_console.txt` (what the console
shows) next to the server; the last 5 sessions are kept as `server_log.1.txt` … `server_log.5.txt`.
The server also remembers finished races (players, places, times) until it is restarted; the launchers fetch them
for the profile stats.

## Building from source

| Part | Location | How |
|---|---|---|
| DS patch (`net.elf`) | `patch/` | `./patch/build.sh` (needs `clang` + `ld.lld`) |
| Launcher + server (Windows) | `launcher/` | `launcher\build_launcher.bat` (needs Python 3.11+) → `launcher\release\` |
| Launcher from source | `launcher/` | `launcher\run_dev.bat` |
| Launcher (macOS, test builds) | `launcher/` | `launcher/build_mac.sh` (GitHub Actions on branch `mac-test`) |
| Online lobby (Cloudflare Worker) | `lobby-worker/` | `npx wrangler deploy` (free Workers plan is enough) |

The prebuilt `patch/net.elf` is built reproducibly from `patch/src`. GitHub Actions builds everything on every push.
Developer notes (German) – project layout, release process, lobby deployment, test tools – are in
[`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md); notes about the game internals and the protocol in
[`docs/RE_NOTES.md`](docs/RE_NOTES.md).

## Known limitations

* Only the **European** version (`B6OP`) is supported.
* The released launcher is Windows-only (a macOS version is in testing; the server runs everywhere).
* Opponent prediction cannot know about walls: at high ping a car that crashes into a wall at full speed briefly
  appears a bit inside it before it glides back. Without prediction the car would lag behind by the same distance.
* Online rooms cannot be hosted from mobile data or behind very strict NATs (joining works) – use Tailscale then.
* Real DS hardware has not been tested.
* The online patch has to share the DS's 4 MB of RAM with the game. Since beta 7 it uses 83 KB; with more it ran
  out of memory with four players on Autovia. If the game crashes, a blue crash screen with details appears –
  please send a screenshot.
* With the OpenGL renderers, melonDS sometimes shows a black screen in this game (also offline, after 10–50 minutes).
  If that happens, switch to the Software renderer in the launcher settings.
* Races only appear in your profile while the server that hosted them is still running.

## Contributing / help wanted

* 🐞 **Bugs:** open an [issue](../../issues) and describe what happened. Save states (`Shift+F1` in melonDS) and
  the files `user\launcher_log.txt`, `user\crash_log.txt` (launcher crashes) and `server\server_log.txt` help a lot – but please don't upload ROMs.
* 🌍 **Community server / networking ideas:** see [Networking](#networking).
* 🌐 **Translations:** all launcher texts are in `launcher/ui/i18n.js`.

## Credits

* [melonDS](https://melonds.kuribo64.net) – the Nintendo DS emulator bundled with the launcher
  (GPL-3.0, source: [github.com/melonDS-emu/melonDS](https://github.com/melonDS-emu/melonDS)). Unmodified official
  build.
* [pywebview](https://pywebview.flowrl.com), [PySDL2](https://github.com/py-sdl/py-sdl2), [PyInstaller](https://pyinstaller.org)
* Online lobby on [Cloudflare Workers](https://workers.cloudflare.com); public addresses via the STUN servers of Cloudflare and Google

## License

Race-O-Rama Online is free software under the **GNU General Public License v3.0** – see [`LICENSE`](LICENSE).

## Legal notice

**This repository and its releases do not contain or distribute any copyrighted game data.** No ROMs, no game
files, no save files, no BIOS or firmware, and no artwork, logos, characters, music or other assets of the
rights holders. The logo and all graphics of the launcher are original work.

Everything distributed here is our own code: a patch, a launcher and a server. To play, you need your own,
legally obtained copy of the game. The launcher applies the patch locally on your computer to your own copy;
the result is never uploaded or shared.

Race-O-Rama Online is a non-commercial fan project. It is **not affiliated with, endorsed, sponsored or approved
by** Disney, Pixar, THQ, Nintendo or any other rights holder. *Cars* and *Cars Race-O-Rama* are trademarks of
their respective owners; *Nintendo DS* is a trademark of Nintendo. All trademarks are used for identification
only. If you are a rights holder and have concerns, please open an issue and we will respond promptly.
