const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const app = express();
const port = process.env.PORT || 3000;
const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'commonplace.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS likes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, post_id)
  );
  CREATE TABLE IF NOT EXISTS follows (
    follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    following_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (follower_id, following_id),
    CHECK (follower_id != following_id)
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expired INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expired_idx ON sessions(expired);
`);

class BetterSqliteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = db.prepare('SELECT sess, expired FROM sessions WHERE sid = ?').get(sid);
      if (!row || row.expired <= Date.now()) {
        db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sess, callback) {
    try {
      const expires = sess.cookie?.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + (sess.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000);
      db.prepare(`
        INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired
      `).run(sid, JSON.stringify(sess), expires);
      db.prepare('DELETE FROM sessions WHERE expired <= ?').run(Date.now());
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  touch(sid, sess, callback) {
    try {
      const expires = sess.cookie?.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + (sess.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000);
      db.prepare('UPDATE sessions SET expired = ? WHERE sid = ?').run(expires, sid);
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  destroy(sid, callback) {
    try {
      db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }
}

const now = () => new Date().toISOString();
const seedUser = db.prepare(`
  INSERT OR IGNORE INTO users (username, name, email, password_hash, bio, avatar_url, created_at)
  VALUES (@username, @name, @email, @password_hash, @bio, @avatar_url, @created_at)
`);
const seedPost = db.prepare(`
  INSERT INTO posts (user_id, body, image_url, created_at)
  SELECT id, @body, @image_url, @created_at FROM users WHERE username = @username
  AND NOT EXISTS (SELECT 1 FROM posts WHERE body = @body AND user_id = users.id)
`);
const seed = db.transaction(() => {
  const people = [
    { username: 'maya', name: 'Maya Chen', email: 'maya@commonplace.social', bio: 'Collecting little moments, good light, and places with excellent pastries.', avatar_url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=160&h=160&fit=crop&crop=faces' },
    { username: 'eli', name: 'Eli Brooks', email: 'eli@commonplace.social', bio: 'Somewhere between a long walk and a short story.', avatar_url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=160&h=160&fit=crop&crop=faces' },
    { username: 'nina', name: 'Nina Alvarez', email: 'nina@commonplace.social', bio: 'Plants, printmaking, and the ritual of making coffee slowly.', avatar_url: 'https://images.unsplash.com/photo-1531123897727-8f129e1688ce?w=160&h=160&fit=crop&crop=faces' },
    { username: 'sam', name: 'Sam Okafor', email: 'sam@commonplace.social', bio: 'Trying to notice more than I scroll past.', avatar_url: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=160&h=160&fit=crop&crop=faces' },
    { username: 'jules', name: 'Jules Martin', email: 'jules@commonplace.social', bio: 'Weekend cook. Weekday dreamer. Always taking the scenic route.', avatar_url: 'https://images.unsplash.com/photo-1524504388940-b1c1722653e1?w=160&h=160&fit=crop&crop=faces' },
    { username: 'theo', name: 'Theo Park', email: 'theo@commonplace.social', bio: 'Finding tiny adventures in familiar neighborhoods.', avatar_url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=160&h=160&fit=crop&crop=faces' }
  ];
  for (const person of people) {
    const passwordHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);
    seedUser.run({ ...person, password_hash: passwordHash, created_at: now() });
    db.prepare('UPDATE users SET password_hash = ? WHERE username = ? AND email = ?').run(passwordHash, person.username, person.email);
  }

  const posts = [
    { username: 'maya', body: 'A slow morning, a very good book, and absolutely nowhere to be. I think this is what the good stuff feels like.', image_url: 'https://images.unsplash.com/photo-1445116572660-236099ec97a0?w=1200&h=760&fit=crop', minutes: 18 },
    { username: 'eli', body: 'Took the long way home and found this tiny bookshop I must have walked past a hundred times. It smells like cedar and old paper.', image_url: 'https://images.unsplash.com/photo-1507842217343-583bb7270b66?w=1200&h=760&fit=crop', minutes: 54 },
    { username: 'nina', body: 'Sunday reset: repotted the stubborn fiddle-leaf, made a playlist for the week, and remembered to buy oat milk. We take the wins.', image_url: '', minutes: 112 },
    { username: 'sam', body: 'The park was full of people doing their own small, lovely things today. Someone was sketching, someone was napping, a dog had a stick bigger than itself.', image_url: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=1200&h=760&fit=crop', minutes: 205 },
    { username: 'jules', body: 'Made soup from whatever was left in the fridge. Turns out a little lemon at the end makes almost anything feel intentional.', image_url: '', minutes: 310 },
    { username: 'theo', body: 'New neighborhood rule: if you see a bakery with the door open before 9, you have to go in. For science.', image_url: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=1200&h=760&fit=crop', minutes: 480 },
    { username: 'maya', body: 'A reminder from my plant shelf: growth is not always dramatic. Sometimes it is one tiny new leaf that took three weeks to show up.', image_url: '', minutes: 850 },
    { username: 'nina', body: 'The market had the first strawberries of the season. Ate half on the walk home and regret nothing.', image_url: 'https://images.unsplash.com/photo-1464965911861-746a04b4bca6?w=1200&h=760&fit=crop', minutes: 1110 },
    { username: 'eli', body: 'A stranger on the train recommended a record shop, so I went two stops past mine. Came home with a jazz album and a better mood.', image_url: '', minutes: 1390 },
    { username: 'jules', body: 'Roasted tomatoes low and slow with garlic and olive oil. The kitchen smelled like a tiny restaurant for three hours.', image_url: '', minutes: 1680 },
    { username: 'sam', body: 'Tried drawing the old clock tower from the park bench. The perspective is questionable but the hour outside was perfect.', image_url: 'https://images.unsplash.com/photo-1473448912268-2022ce9509d8?w=1200&h=760&fit=crop', minutes: 2010 },
    { username: 'theo', body: 'Found a little free library tucked beside a bus stop. Left a mystery novel, took a book of poems. Fair trade.', image_url: '', minutes: 2370 },
    { username: 'maya', body: 'Someone left a tiny note on the cafe counter that said “you are doing better than you think.” Keeping that one.', image_url: '', minutes: 2780 },
    { username: 'eli', body: 'The river path was foggy this morning and the whole city sounded softer. Took the scenic route, obviously.', image_url: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=1200&h=760&fit=crop', minutes: 3210 },
    { username: 'nina', body: 'Repotted the little pothos cutting I thought I had lost. Three new roots. Tiny victories everywhere.', image_url: '', minutes: 3660 },
    { username: 'sam', body: 'A kid at the farmers market was explaining every apple variety to their grandparent like a very charming professor.', image_url: '', minutes: 4120 },
    { username: 'jules', body: 'Made enough dumplings to feed the whole block. Froze a tray for later and called that future-me meal prep.', image_url: '', minutes: 4590 },
    { username: 'theo', body: 'There is a bench on the east side of the garden that gets exactly one patch of sunlight at 4 pm. New favorite place.', image_url: 'https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=1200&h=760&fit=crop', minutes: 5080 },
    { username: 'maya', body: 'Tried the bakery special instead of my usual. Cardamom bun. My usual has some serious competition now.', image_url: '', minutes: 5590 },
    { username: 'nina', body: 'Rain against the studio windows, ink drying on the press, and nowhere else I need to be. A good afternoon.', image_url: '', minutes: 6140 },
    { username: 'eli', body: 'Finally fixed the wobbly kitchen chair. It took one washer and six months of saying “I should fix that.”', image_url: '', minutes: 6710 },
    { username: 'sam', body: 'Walked without headphones for once. Heard birds, a basketball bouncing, somebody practicing piano with the window open.', image_url: 'https://images.unsplash.com/photo-1448375240586-882707db888b?w=1200&h=760&fit=crop', minutes: 7300 },
    { username: 'jules', body: 'A friend taught me their grandmother’s trick for crispy potatoes: rough up the edges before they go in the oven.', image_url: '', minutes: 7910 },
    { username: 'theo', body: 'The corner shop owner remembered my coffee order today. It is a small city, and I like it that way.', image_url: '', minutes: 8540 },
    { username: 'maya', body: 'A little photo walk after work. No plan, no route, just following the nice light until it was gone.', image_url: 'https://images.unsplash.com/photo-1470770841072-f978cf4d019e?w=1200&h=760&fit=crop', minutes: 9190 },
    { username: 'eli', body: 'Picked up a library hold I forgot about. The book had been waiting patiently for three weeks, which feels relatable.', image_url: '', minutes: 9860 },
    { username: 'nina', body: 'My first attempt at sourdough was more “rustic brick” than bread, but the butter was excellent and the company was kind.', image_url: '', minutes: 10550 },
    { username: 'sam', body: 'The community garden is looking wildly alive after the rain. Someone planted sunflowers along the fence and they are taller than me.', image_url: 'https://images.unsplash.com/photo-1490750967868-88aa4486c946?w=1200&h=760&fit=crop', minutes: 11260 },
    { username: 'jules', body: 'The good bowl is just the leftovers arranged nicely with a fried egg on top. Dinner understood the assignment.', image_url: '', minutes: 11990 },
    { username: 'theo', body: 'Took a bus to the end of the line just to see what was there. A waterfront path, a tiny museum, and a very good lemonade.', image_url: '', minutes: 12740 },
    { username: 'maya', body: 'Today’s small joy: the exact song I wanted came on while I was crossing the bridge at sunset.', image_url: '', minutes: 13510 },
    { username: 'nina', body: 'Swapped cuttings with a neighbor and came home with a little jade plant named Gerald. He is settling in.', image_url: '', minutes: 14300 },
    { username: 'eli', body: 'Rainy afternoon plan: soup, old records, and absolutely no errands. Highly recommend.', image_url: '', minutes: 15120 },
    { username: 'sam', body: 'Found a new route through the park that passes the pond. There are ducklings. This is now the route.', image_url: '', minutes: 15960 },
    { username: 'jules', body: 'Made a playlist for a friend’s long drive. Thirty songs and not a single skip. Feeling proud of this one.', image_url: '', minutes: 16830 },
    { username: 'theo', body: 'A good day to leave the phone in a pocket and let the neighborhood surprise you.', image_url: '', minutes: 17720 },
    { username: 'maya', body: 'Put fresh sheets on the bed before work. Coming home to them felt like a very small gift from past-me.', image_url: '', minutes: 18630 }
  ];
  for (const post of posts) {
    seedPost.run({ ...post, created_at: new Date(Date.now() - post.minutes * 60_000).toISOString() });
  }

  const addFollow = db.prepare(`
    INSERT OR IGNORE INTO follows (follower_id, following_id, created_at)
    SELECT follower.id, following.id, @created_at FROM users follower, users following
    WHERE follower.username = @follower AND following.username = @following
  `);
  for (const [follower, following] of [['maya', 'eli'], ['maya', 'nina'], ['maya', 'sam'], ['eli', 'maya'], ['nina', 'maya'], ['sam', 'eli'], ['jules', 'maya'], ['theo', 'nina']]) {
    addFollow.run({ follower, following, created_at: now() });
  }

  const addComment = db.prepare(`
    INSERT INTO comments (post_id, user_id, body, created_at)
    SELECT posts.id, users.id, @body, @created_at FROM posts, users
    WHERE posts.id = @post_id AND users.username = @username
    AND NOT EXISTS (SELECT 1 FROM comments WHERE post_id = @post_id AND body = @body)
  `);
  const mayaPost = db.prepare("SELECT id FROM posts WHERE body LIKE 'A slow morning%' LIMIT 1").get();
  if (mayaPost) {
    addComment.run({ post_id: mayaPost.id, username: 'eli', body: 'This is your sign to stay on that page a little longer.', created_at: new Date(Date.now() - 12 * 60_000).toISOString() });
    addComment.run({ post_id: mayaPost.id, username: 'nina', body: 'The best kind of morning ☀️', created_at: new Date(Date.now() - 8 * 60_000).toISOString() });
  }
  const eliPost = db.prepare("SELECT id FROM posts WHERE body LIKE 'Took the long way%' LIMIT 1").get();
  if (eliPost) {
    addComment.run({ post_id: eliPost.id, username: 'maya', body: 'Adding it to my weekend list immediately.', created_at: new Date(Date.now() - 30 * 60_000).toISOString() });
  }

  const like = db.prepare(`
    INSERT OR IGNORE INTO likes (user_id, post_id, created_at)
    SELECT users.id, posts.id, @created_at FROM users, posts
    WHERE users.username = @username AND posts.id = @post_id
  `);
  const liked = db.prepare('SELECT id FROM posts ORDER BY id LIMIT 4').all();
  for (const [index, post] of liked.entries()) {
    like.run({ username: index % 2 ? 'nina' : 'eli', post_id: post.id, created_at: now() });
  }
});
seed();

app.use(express.json({ limit: '20kb' }));
app.use(session({
  store: new BetterSqliteSessionStore(),
  secret: process.env.SESSION_SECRET || 'commonplace-local-demo-secret-change-before-deploy',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 7 * 24 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const userSelect = `
  SELECT users.id, users.username, users.name, users.bio, users.avatar_url,
    users.created_at,
    (SELECT COUNT(*) FROM follows WHERE following_id = users.id) AS follower_count,
    (SELECT COUNT(*) FROM follows WHERE follower_id = users.id) AS following_count
  FROM users
`;
const publicUser = (row) => row && ({
  id: row.id,
  username: row.username,
  name: row.name,
  bio: row.bio,
  avatarUrl: row.avatar_url,
  createdAt: row.created_at,
  followerCount: row.follower_count,
  followingCount: row.following_count
});
const getUserById = db.prepare(`${userSelect} WHERE users.id = ?`);
const sampleAccountIds = new Set(db.prepare(`
  SELECT id FROM users WHERE username IN ('maya', 'eli', 'nina', 'sam', 'jules', 'theo')
`).all().map((row) => row.id));
const authRequired = (req, res, next) => {
  if (!req.session.userId || sampleAccountIds.has(Number(req.session.userId))) return res.status(401).json({ error: 'Please sign in to continue.' });
  next();
};
const FEED_PAGE_SIZE = 8;
const getFeed = db.prepare(`
  SELECT posts.id, posts.body, posts.image_url, posts.created_at,
    users.id AS user_id, users.username, users.name, users.avatar_url,
    EXISTS(SELECT 1 FROM follows WHERE follower_id = @viewer_id AND following_id = users.id) AS author_following,
    (SELECT COUNT(*) FROM likes WHERE likes.post_id = posts.id) AS like_count,
    (SELECT COUNT(*) FROM comments WHERE comments.post_id = posts.id) AS comment_count,
    EXISTS(SELECT 1 FROM likes WHERE likes.post_id = posts.id AND likes.user_id = @viewer_id) AS liked
  FROM posts JOIN users ON users.id = posts.user_id
  WHERE (
    @scope = 'all' OR users.id = @viewer_id OR EXISTS(
      SELECT 1 FROM follows WHERE follower_id = @viewer_id AND following_id = users.id
    )
  )
  AND (
    @cursor_created_at IS NULL OR posts.created_at < @cursor_created_at OR
    (posts.created_at = @cursor_created_at AND posts.id < @cursor_id)
  )
  ORDER BY posts.created_at DESC, posts.id DESC LIMIT @limit
`);
const getComments = db.prepare(`
  SELECT comments.id, comments.body, comments.created_at,
    users.id AS user_id, users.username, users.name, users.avatar_url
  FROM comments JOIN users ON users.id = comments.user_id
  WHERE comments.post_id = ? ORDER BY comments.created_at ASC LIMIT 20
`);
const shapePost = (post, viewerId, includeComments = true) => ({
  id: post.id,
  body: post.body,
  imageUrl: post.image_url,
  createdAt: post.created_at,
  likeCount: post.like_count,
  commentCount: post.comment_count,
  liked: Boolean(post.liked),
  author: { id: post.user_id, username: post.username, name: post.name, avatarUrl: post.avatar_url, isFollowing: Boolean(post.author_following) },
  comments: includeComments ? getComments.all(post.id).map((comment) => ({
    id: comment.id,
    body: comment.body,
    createdAt: comment.created_at,
    author: { id: comment.user_id, username: comment.username, name: comment.name, avatarUrl: comment.avatar_url }
  })) : []
});
const isSafeImageUrl = (value) => {
  if (!value) return true;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
};

app.get('/api/me', (req, res) => {
  if (!req.session.userId || sampleAccountIds.has(Number(req.session.userId))) return res.status(401).json({ error: 'Please sign in to continue.' });
  const row = getUserById.get(req.session.userId);
  if (!row) return res.status(401).json({ error: 'Please sign in again.' });
  res.json({ user: publicUser(row) });
});

app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email);
  if (!user || sampleAccountIds.has(user.id) || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: 'That email and password do not match.' });
  }
  req.session.userId = user.id;
  res.json({ user: publicUser(getUserById.get(user.id)) });
});

app.post('/api/auth/register', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const username = String(req.body.username || '').trim().toLowerCase().replace(/^@/, '');
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 50) return res.status(400).json({ error: 'Your name must be between 2 and 50 characters.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: 'Username must be 3–20 letters, numbers, or underscores.' });
  if (password.length < 8) return res.status(400).json({ error: 'Choose a password with at least 8 characters.' });
  try {
    const result = db.prepare(`
      INSERT INTO users (username, name, email, password_hash, bio, avatar_url, created_at)
      VALUES (?, ?, ?, ?, '', '', ?)
    `).run(username, name, email, await bcrypt.hash(password, 10), now());
    req.session.userId = Number(result.lastInsertRowid);
    res.status(201).json({ user: publicUser(getUserById.get(req.session.userId)) });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ error: 'That email or username is already in use.' });
    throw error;
  }
});

app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get('/api/feed', authRequired, (req, res) => {
  const scope = req.query.scope === 'following' ? 'following' : 'all';
  let cursor = null;
  if (req.query.cursor !== undefined) {
    try {
      cursor = JSON.parse(Buffer.from(String(req.query.cursor), 'base64url').toString('utf8'));
      if (!Number.isSafeInteger(cursor.id) || typeof cursor.createdAt !== 'string' || Number.isNaN(Date.parse(cursor.createdAt))) {
        throw new Error('Invalid feed cursor');
      }
    } catch {
      return res.status(400).json({ error: 'Invalid feed cursor.' });
    }
  }
  const rows = getFeed.all({
    viewer_id: req.session.userId,
    scope,
    cursor_created_at: cursor?.createdAt ?? null,
    cursor_id: cursor?.id ?? null,
    limit: FEED_PAGE_SIZE + 1
  });
  const hasMore = rows.length > FEED_PAGE_SIZE;
  const posts = rows.slice(0, FEED_PAGE_SIZE);
  const lastPost = posts.at(-1);
  const nextCursor = hasMore && lastPost
    ? Buffer.from(JSON.stringify({ createdAt: lastPost.created_at, id: lastPost.id })).toString('base64url')
    : null;
  res.json({ posts: posts.map((post) => shapePost(post, req.session.userId)), nextCursor });
});

app.get('/api/discover', authRequired, (req, res) => {
  const people = db.prepare(`${userSelect}
    WHERE users.id != ? ORDER BY follower_count DESC, users.name LIMIT 12
  `).all(req.session.userId).map((row) => ({
    ...publicUser(row),
    isFollowing: Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(req.session.userId, row.id))
  }));
  res.json({ people });
});

app.get('/api/search', authRequired, (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 80);
  if (!query) return res.json({ people: [], posts: [] });
  const pattern = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
  const people = db.prepare(`${userSelect}
    WHERE users.id != ? AND (users.name LIKE ? ESCAPE '\\' OR users.username LIKE ? ESCAPE '\\')
    ORDER BY users.name LIMIT 8
  `).all(req.session.userId, pattern, pattern).map((row) => ({
    ...publicUser(row),
    isFollowing: Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(req.session.userId, row.id))
  }));
  const posts = db.prepare(`
    SELECT posts.id, posts.body, posts.image_url, posts.created_at,
      users.id AS user_id, users.username, users.name, users.avatar_url,
      EXISTS(SELECT 1 FROM follows WHERE follower_id = @viewer_id AND following_id = users.id) AS author_following,
      (SELECT COUNT(*) FROM likes WHERE likes.post_id = posts.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE comments.post_id = posts.id) AS comment_count,
      EXISTS(SELECT 1 FROM likes WHERE likes.post_id = posts.id AND likes.user_id = @viewer_id) AS liked
    FROM posts JOIN users ON users.id = posts.user_id
    WHERE posts.body LIKE @pattern ESCAPE '\\' ORDER BY posts.created_at DESC LIMIT 20
  `).all({ viewer_id: req.session.userId, pattern });
  res.json({ people, posts: posts.map((post) => shapePost(post, req.session.userId)) });
});

app.get('/api/users/:id', authRequired, (req, res) => {
  const row = getUserById.get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'That profile could not be found.' });
  const isFollowing = Boolean(db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(req.session.userId, row.id));
  const posts = db.prepare(`
    SELECT posts.id, posts.body, posts.image_url, posts.created_at,
      users.id AS user_id, users.username, users.name, users.avatar_url,
      EXISTS(SELECT 1 FROM follows WHERE follower_id = @viewer_id AND following_id = users.id) AS author_following,
      (SELECT COUNT(*) FROM likes WHERE likes.post_id = posts.id) AS like_count,
      (SELECT COUNT(*) FROM comments WHERE comments.post_id = posts.id) AS comment_count,
      EXISTS(SELECT 1 FROM likes WHERE likes.post_id = posts.id AND likes.user_id = @viewer_id) AS liked
    FROM posts JOIN users ON users.id = posts.user_id
    WHERE users.id = @profile_id ORDER BY posts.created_at DESC LIMIT 50
  `).all({ viewer_id: req.session.userId, profile_id: row.id });
  res.json({ user: { ...publicUser(row), isFollowing }, posts: posts.map((post) => shapePost(post, req.session.userId)) });
});

app.post('/api/posts', authRequired, (req, res) => {
  const body = String(req.body.body || '').trim();
  const imageUrl = String(req.body.imageUrl || '').trim();
  if (!body || body.length > 280) return res.status(400).json({ error: 'A post must be between 1 and 280 characters.' });
  if (imageUrl.length > 1000 || !isSafeImageUrl(imageUrl)) return res.status(400).json({ error: 'Use a valid http or https image URL.' });
  const result = db.prepare('INSERT INTO posts (user_id, body, image_url, created_at) VALUES (?, ?, ?, ?)').run(req.session.userId, body, imageUrl, now());
  const inserted = db.prepare(`
    SELECT posts.id, posts.body, posts.image_url, posts.created_at,
      users.id AS user_id, users.username, users.name, users.avatar_url,
      EXISTS(SELECT 1 FROM follows WHERE follower_id = ? AND following_id = users.id) AS author_following,
      0 AS like_count, 0 AS comment_count, 0 AS liked
    FROM posts JOIN users ON users.id = posts.user_id WHERE posts.id = ?
  `).get(req.session.userId, Number(result.lastInsertRowid));
  res.status(201).json({ post: shapePost(inserted, req.session.userId) });
});

app.post('/api/posts/:id/like', authRequired, (req, res) => {
  const postId = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM posts WHERE id = ?').get(postId)) return res.status(404).json({ error: 'That post could not be found.' });
  const existing = db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?').get(req.session.userId, postId);
  if (existing) db.prepare('DELETE FROM likes WHERE user_id = ? AND post_id = ?').run(req.session.userId, postId);
  else db.prepare('INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)').run(req.session.userId, postId, now());
  res.json({ liked: !existing, likeCount: db.prepare('SELECT COUNT(*) AS count FROM likes WHERE post_id = ?').get(postId).count });
});

app.post('/api/posts/:id/comments', authRequired, (req, res) => {
  const postId = Number(req.params.id);
  const body = String(req.body.body || '').trim();
  if (!body || body.length > 280) return res.status(400).json({ error: 'A comment must be between 1 and 280 characters.' });
  if (!db.prepare('SELECT 1 FROM posts WHERE id = ?').get(postId)) return res.status(404).json({ error: 'That post could not be found.' });
  const result = db.prepare('INSERT INTO comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)').run(postId, req.session.userId, body, now());
  const comment = db.prepare(`
    SELECT comments.id, comments.body, comments.created_at,
      users.id AS user_id, users.username, users.name, users.avatar_url
    FROM comments JOIN users ON users.id = comments.user_id WHERE comments.id = ?
  `).get(Number(result.lastInsertRowid));
  res.status(201).json({ comment: {
    id: comment.id,
    body: comment.body,
    createdAt: comment.created_at,
    author: { id: comment.user_id, username: comment.username, name: comment.name, avatarUrl: comment.avatar_url }
  }, commentCount: db.prepare('SELECT COUNT(*) AS count FROM comments WHERE post_id = ?').get(postId).count });
});

app.post('/api/users/:id/follow', authRequired, (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.session.userId) return res.status(400).json({ error: 'You cannot follow yourself.' });
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(targetId)) return res.status(404).json({ error: 'That profile could not be found.' });
  const existing = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(req.session.userId, targetId);
  if (existing) db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(req.session.userId, targetId);
  else db.prepare('INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)').run(req.session.userId, targetId, now());
  const followerCount = db.prepare('SELECT COUNT(*) AS count FROM follows WHERE following_id = ?').get(targetId).count;
  res.json({ following: !existing, followerCount });
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(port, () => console.log(`Commonplace is running at http://localhost:${port}`));
