# Commonplace

A small social app for sharing everyday moments. The frontend is plain HTML, CSS, and JavaScript; Express serves the app and JSON API, while SQLite stores accounts, posts, comments, likes, follows, and sessions.

## Run locally

Requires Node.js 20 or newer.

```powershell
npm install
npm start
```

Open http://localhost:3000. New visitors can sign in or create an account. Sample profiles and posts appear in the feed, but sample profiles cannot be used to sign in.

The database and session files are created in `data/` on first run. Seed content is inserted once and is safe to keep between restarts. New accounts can be created from the sign-in dialog.

## Features

- Profiles with bios, posts, and follower/following counts
- Create posts with optional image URLs
- Comment on posts and toggle likes
- Follow and unfollow people; browse a personalized following feed
- Search people and post text
- Password hashing and SQLite-backed sessions

For deployment, set a unique `SESSION_SECRET` environment variable and use HTTPS.
