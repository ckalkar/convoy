# Convoy

Two or more cars, one destination. Every driver opens the same link and gets:

- a live map with turn-by-turn directions, and every car that has chosen to be visible
- **Talk**: a walkie-talkie to all cars
- **SOS**: alarm and location to every car
- **Food / Fuel / Washroom**: finds the next one ahead and suggests it to everyone
- **Visible / Hidden**: share or hide your location at any time

No login and no API keys.

## Put it online (free, about 5 minutes)

Phones only allow GPS and the microphone on `https` pages, so it needs a proper host. Render gives you `https` automatically.

1. Create a new repository on github.com. Choose **uploading an existing file** and drag in everything from this folder, including the `public` folder.
2. On render.com choose **New > Web Service**, pick that repository and select the **Free** plan. Set Build command to `npm install` and Start command to `npm start`.
3. When it finishes, you get a link such as `https://convoy-abcd.onrender.com`. Share it with anyone. Each trip then has its own invite link.

It also runs on any host that supports Node 18+ and WebSockets. A `Dockerfile` is included. Run a **single instance**: convoys live in its memory.

Render's free plan sleeps after 15 minutes without traffic and takes about a minute to wake. Open the link shortly before you leave.

### Run it on your computer

    npm install
    npm start

Open http://localhost:3000. Tap **Trying it out at a desk?** to make your car drive by itself. Open the invite link in a second tab to be a second car.

## Before you rely on it

- **Keep the app on screen.** Phone browsers pause GPS and sound for pages in the background or behind a locked screen. The app keeps the screen awake while it is open.
- **SOS reaches the other cars, not emergency services.** It needs a data connection.
- **No live traffic.** Arrival times assume clear roads.
- **Stops come from OpenStreetMap.** Some places are missing, and opening hours are shown only when listed.
- Mount the phone and let a passenger use the buttons where you can.

## Privacy

- Positions stay in the server's memory only. Hiding yourself deletes yours at once. An SOS shows your location until you end it.
- Anyone with an invite link can join that convoy, so share it only with your group.
- Voice is relayed live and is not recorded. It is encrypted to and from the server, not end to end.
- Search text, route start and end points, and the map area viewed go to the OpenStreetMap-based services below.

## Map services

| Use | Service | Set in |
|---|---|---|
| Map images | tile.openstreetmap.org | `public/map.js` |
| Directions | router.project-osrm.org | `public/geo.js` |
| Search | Nominatim, then Photon | `public/geo.js` |
| Stops | Overpass (two servers), then Nominatim | `public/geo.js` |

These are free community servers with fair-use limits and no guarantees. They suit friends and family. For a public launch, change these addresses to a paid provider.
