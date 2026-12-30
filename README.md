# TFI Banisa Cards — Real-Time Telugu Cinema Card Battle

A real-time multiplayer Top-Trumps style card battle game themed around the Telugu Film Industry (TFI).

## Project Structure
- `src/data/tfiCards.json` — Modular, expandable JSON database with 53 iconic TFI personalities across 6 categories (Heroes, Heroines, Character Artists, Comedians, Directors, Music Directors). Add new actors, dialogues, stats, or custom portrait `imageUrl` values here.
- `server.js` — Express + Socket.io real-time multiplayer room server supporting 2–8 players, room codes, deck filters, simultaneous flips, War/Tie-Breaker Pots, and live reactions.
- `public/index.html` — Self-contained mobile-first frontend with 3D card-flip animations, Web Audio sound effects, BroadcastChannel multi-tab sync, and AI Bot mode.

## Quick Start (Local Multiplayer Server)
```bash
npm install
npm start
```
Then open `http://localhost:3000` in your browser and share the Room Code with friends.
