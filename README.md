# Globe TV

Spin the globe, pick a country, watch what's on there.

![The globe, channel list and player](docs/screenshot.png)

<sub>The picture in the player is a generated test stream.</sub>

A static world TV explorer with no backend, account or API key. Channels come from the community-run [iptv-org](https://github.com/iptv-org) lists. Sibling of [Globe Radio](https://github.com/BLemine/globe-radio).

## Run it

Requires Node.js 22.

```bash
npm ci
npm run build
npm run serve     # http://localhost:8080
```

`dist/globe-tv-single.html` is the whole app in one file and opens straight from disk.

| Command | What it does |
| --- | --- |
| `npm run channels` | Refresh `public/tv.json` without testing streams |
| `npm run check` | Refresh it and keep only streams that work in a browser (up to about 20 minutes) |
| `npm test` | Test the channel filter and the stream checker |

## Deploy

1. Push to a public GitHub repo.
2. In Settings, Pages, set the source to GitHub Actions.
3. Run the "Deploy to GitHub Pages" workflow.

It then runs every morning. GitHub pauses scheduled workflows after 60 days without repo activity. On a custom domain, change `SITE_ORIGIN` in the workflow to match, since the checker tests streams for that address.

## Install as an app

Globe TV is a PWA. Chrome, Edge and Android show an Install button. In Safari the same button explains Add to Home Screen (iPhone, iPad) or Add to Dock (Mac).

- The app and the last channel list are kept on the device, so it opens offline. Watching still needs a connection.
- Video, playlists and logos are never cached.
- A new version waits until you press Update, so it never interrupts a channel. The daily channel list needs no update.

The service worker is `src/sw.js`. The build fills in its version from the content of the app files.

## Keys

| Key | Action |
| --- | --- |
| `←` `→` | Previous or next channel |
| `Space` | Play or pause |
| `R` | Surprise me |
| `S` | Save channel |
| `B` | Big screen |
| `F` | Fullscreen |
| `M` | Mute |
| `/` | Search |

## Which channels are listed

Only https HLS streams that need no special headers. Left out: adult and closed channels, everything on iptv-org's blocklist, bare IP addresses, and unusual ports unless the host is the channel's own domain. With `npm run check`, a stream must also answer with the CORS headers browsers need, from playlist to first video segment, and carry no DRM.

The checker opens at most 8 streams at a time per server, and keeps channels that answer "too many requests" (HTTP 429), since that says nothing about the channel. It sees the world from GitHub's servers, so some region-locked channels are misjudged.

Safari uses its built-in player first and falls back to hls.js. Other browsers use hls.js.

**Rights.** Globe TV hosts no video, but the streams are submitted by the public and a listing does not prove that a broadcaster allows embedding. To remove a channel, add its id to `exclude.json`, for example `["SomeChannel.fr"]`, and redeploy.

## Map

Shapes are from Natural Earth. Western Sahara's northern line follows the 27°40′ parallel and is dashed, as in Globe Radio.
