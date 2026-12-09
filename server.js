
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');

const scrypt = promisify(crypto.scrypt);
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const production = process.env.NODE_ENV === 'production';
const cookieName = production ? '__Host-capsa' : 'capsa_session';
const ttl = 8 * 60 * 60 * 1000;
const dataDir = path.join(__dirname, 'data');

fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'portal.sqlite'));

db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('superadmin','employee')), active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS permissions(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, app TEXT NOT NULL, PRIMARY KEY(user_id,app));
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, actor INTEGER REFERENCES users(id), action TEXT NOT NULL, target INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`);

if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'deleted_at')) {
  db.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT');
}

function appUrl(key, fallback = null) {
  const value = process.env[key]?.trim() || fallback;

  if (!value) return null;

  try {
    const url = new URL(value);

    if (url.protocol === 'https:' && !url.username && !url.password) {
      return url.href;
    }
  } catch {}

  throw new Error(`${key} must be a valid HTTPS URL`);
}

const apps = [
  {
    id: 'ceo',
    name: 'CEO',
    short: 'CEO',
    description: 'Oversee company-wide operations, performance and strategic activities.',
    tag: 'Executive oversight',
    url: appUrl('CEO_APP_URL', 'https://autonexa.ai/capsa/app/ceo/')
  },
  {
    id: 'hr',
    name: 'Human Resources',
    short: 'HR',
    description: 'Manage employee attendance, time records, payroll and workforce operations.',
    tag: 'Timekeeping & Payroll',
    url: appUrl('HR_APP_URL')
  },
  {
    id: 'tender',
    name: 'Tender & Contracts',
    short: 'Tenders',
    description: 'Manage opportunities, tender submissions and contract records.',
    tag: 'Commercial operations',
    url: appUrl('TENDER_APP_URL')
  },
  {
    id: 'project',
    name: 'Project Management',
    short: 'Projects',
    description: 'Monitor project progress, milestones and delivery activities.',
    tag: 'Project delivery',
    url: appUrl('PROJECT_APP_URL')
  }
];

const ids = apps.map(a => a.id);
const hashToken = value => crypto.createHash('sha256').update(value).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');
const validPassword = p => typeof p === 'string' && p.length >= 12 && p.length <= 128;
const validEmail = e => typeof e === 'string' && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const normEmail = e => typeof e === 'string' ? e.trim().toLowerCase() : '';

const audit = (actor, action, target = null) =>
  db.prepare('INSERT INTO audit(actor,action,target) VALUES(?,?,?)').run(actor,action,target);

async function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');

  const key = await scrypt(password,salt,64,{
    N:32768,
    r:8,
    p:1,
    maxmem:64 * 1024 * 1024
  });

  return `${salt}:${key.toString('hex')}`;
}

async function verify(password,stored) {
  const [salt,key] = stored.split(':');

  const actual = await scrypt(password,salt,64,{
    N:32768,
    r:8,
    p:1,
    maxmem:64 * 1024 * 1024
  });

  return crypto.timingSafeEqual(actual,Buffer.from(key,'hex'));
}

function fail(status,message) {
  throw Object.assign(new Error(message),{status});
}

function permissions(user) {
  return user.role === 'superadmin'
    ? ids
    : db.prepare('SELECT app FROM permissions WHERE user_id=?')
        .all(user.id)
        .map(p => p.app);
}

function safeUser(user) {
  return {
    id:user.id,
    name:user.name,
    email:user.email,
    role:user.role,
    active:!!user.active,
    mustChange:!!user.must_change,
    permissions:permissions(user),
    createdAt:user.created_at
  };
}

function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');

  try {
    const value = fn();
    db.exec('COMMIT');
    return value;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function assign(id,list) {
  db.prepare('DELETE FROM permissions WHERE user_id=?').run(id);

  for (const app of list) {
    db.prepare('INSERT INTO permissions(user_id,app) VALUES(?,?)').run(id,app);
  }
}

function validateUser(body,creating) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = normEmail(body.email);

  if (!name || name.length > 100 || !validEmail(email)) {
    fail(400,'Enter a valid name and email.');
  }

  if (creating && !validPassword(body.password)) {
    fail(400,'Use a password between 12 and 128 characters.');
  }

  if (!Array.isArray(body.permissions) || body.permissions.some(p => !ids.includes(p))) {
    fail(400,'Invalid application permissions.');
  }

  return {
    name,
    email,
    permissions:[...new Set(body.permissions)],
    active:body.active !== false ? 1 : 0
  };
}

function cookie(res,token,maxAge) {
  res.setHeader('Set-Cookie',`${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${production ? '; Secure' : ''}`);
}

function session(req) {
  const token = (req.headers.cookie || '')
    .split(';')
    .map(s => s.trim())
    .find(s => s.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);

  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const key = hashToken(token);

  const user = db.prepare('SELECT u.* FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token=? AND s.expires>? AND u.active=1 AND u.deleted_at IS NULL')
    .get(key,Date.now());

  return user ? {user,key} : null;
}

function send(res,status,payload) {
  res.writeHead(status,{
    'Content-Type':'application/json; charset=utf-8'
  });

  res.end(JSON.stringify(payload));
}

async function json(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) {
    fail(415,'JSON required.');
  }

  let size = 0;
  const chunks = [];

  for await (const chunk of req) {
    size += chunk.length;

    if (size > 16384) {
      fail(413,'Request too large.');
    }

    chunks.push(chunk);
  }

  try {
    const obj = JSON.parse(Buffer.concat(chunks).toString());

    if (!obj || Array.isArray(obj) || typeof obj !== 'object') {
      throw Error();
    }

    return obj;
  } catch {
    fail(400,'Invalid request.');
  }
}

const attempts = new Map();

function limit(key,max = 8) {
  const now = Date.now();
  let item = attempts.get(key);

  if (!item || item.until < now) {
    item = {
      count:0,
      until:now + 15 * 60 * 1000
    };
  }

  if (item.count >= max) {
    fail(429,'Too many attempts. Try again later.');
  }

  item.count++;

  attempts.set(key,item);
}

setInterval(() => {
  const now = Date.now();

  for (const [key,value] of attempts) {
    if (value.until < now) attempts.delete(key);
  }

  db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
},60000).unref();

async function main() {
  const dummy = await passwordHash(newToken());

  if (!db.prepare("SELECT id FROM users WHERE role='superadmin'").get()) {
    const email = normEmail(process.env.ADMIN_EMAIL);
    const password = process.env.ADMIN_PASSWORD;

    if (!validEmail(email) || !validPassword(password)) {
      throw Error('Set ADMIN_EMAIL and an ADMIN_PASSWORD of 12–128 characters in .env before starting.');
    }

    const hash = await passwordHash(password);

    db.prepare("INSERT INTO users(name,email,password,role,must_change) VALUES(?,?,?,'superadmin',1)")
      .run(process.env.ADMIN_NAME || 'CAPSA Administrator',email,hash);
  }

  const server = http.createServer(async (req,res) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('Cache-Control','no-store');

    if (production) {
      res.setHeader('Strict-Transport-Security','max-age=31536000');
    }

    try {
      const url = new URL(req.url,'http://localhost');
      const route = url.pathname;
      const method = req.method;

      if (!route.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          fail(405,'Method not allowed.');
        }

        const files = {
          '/':['index.html','text/html; charset=utf-8'],
          '/index.html':['index.html','text/html; charset=utf-8'],
          '/styles.css':['styles.css','text/css; charset=utf-8'],
          '/layout.css':['layout.css','text/css; charset=utf-8'],
          '/app.js':['app.js','text/javascript; charset=utf-8'],
          '/assets/CapsaLogo.png':['assets/CapsaLogo.png','image/png']
        };

        const file = Object.hasOwn(files,route) ? files[route] : null;

        if (!file) fail(404,'Not found.');

        const filename = path.join(__dirname,'public',file[0]);

        if (!fs.existsSync(filename)) {
          fail(404,'Not found.');
        }

        res.writeHead(200,{
          'Content-Type':file[1]
        });

        return method === 'HEAD'
          ? res.end()
          : res.end(fs.readFileSync(filename));
      }

      if (['POST','PATCH','DELETE'].includes(method) && (req.headers['x-capsa-request'] !== '1' || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin'))) {
        fail(403,'Invalid request origin.');
      }

      const auth = session(req);

      if (route === '/api/login' && method === 'POST') {
        limit(`login:${req.socket.remoteAddress}`,30);

        const body = await json(req);
        const email = normEmail(body.email);

        if (!validEmail(email) || typeof body.password !== 'string' || body.password.length > 128) {
          fail(401,'Invalid email or password.');
        }

        limit(`account:${email}`);

        let user = db.prepare('SELECT * FROM users WHERE email=? AND deleted_at IS NULL').get(email);

        const good = await verify(body.password,user?.password || dummy);

        if (!user || !user.active || !good) {
          fail(401,'Invalid email or password.');
        }

        const current = db.prepare('SELECT * FROM users WHERE id=? AND active=1 AND deleted_at IS NULL').get(user.id);

        if (!current || current.password !== user.password || current.email !== email) {
          fail(401,'Invalid email or password.');
        }

        user = current;

        attempts.delete(`account:${email}`);

        if (auth) {
          db.prepare('DELETE FROM sessions WHERE token=?').run(auth.key);
        }

        const token = newToken();

        db.prepare('INSERT INTO sessions VALUES(?,?,?)')
          .run(hashToken(token),user.id,Date.now() + ttl);

        audit(user.id,'login');

        cookie(res,token,ttl / 1000);

        return send(res,200,{
          user:safeUser(user)
        });
      }

      if (!auth) {
        fail(401,'Please sign in.');
      }

      const user = auth.user;

      if (route === '/api/me' && method === 'GET') {
        return send(res,200,{
          user:safeUser(user)
        });
      }

      if (route === '/api/logout' && method === 'POST') {
        db.prepare('DELETE FROM sessions WHERE token=?').run(auth.key);

        cookie(res,'',0);

        return send(res,200,{
          ok:true
        });
      }

      if (route === '/api/password' && method === 'POST') {
        limit(`password:${user.id}`);

        const body = await json(req);

        if (!validPassword(body.newPassword) || typeof body.currentPassword !== 'string' || body.currentPassword.length > 128) {
          fail(400,'Enter your current password and a new password of at least 12 characters.');
        }

        if (!await verify(body.currentPassword,user.password)) {
          fail(400,'Current password is incorrect.');
        }

        if (body.newPassword === body.currentPassword) {
          fail(400,'Choose a different password.');
        }

        const hash = await passwordHash(body.newPassword);
        const token = newToken();

        transaction(() => {
          const updated = db.prepare('UPDATE users SET password=?,must_change=0 WHERE id=? AND active=1 AND deleted_at IS NULL AND password=?')
            .run(hash,user.id,user.password);

          if (!updated.changes) {
            fail(401,'Please sign in again.');
          }

          db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);

          db.prepare('INSERT INTO sessions VALUES(?,?,?)')
            .run(hashToken(token),user.id,Date.now() + ttl);

          audit(user.id,'password changed',user.id);
        });

        cookie(res,token,ttl / 1000);

        return send(res,200,{
          user:safeUser(db.prepare('SELECT * FROM users WHERE id=?').get(user.id))
        });
      }

      if (user.must_change) {
        fail(403,'Change your temporary password first.');
      }

      if (route === '/api/email' && method === 'POST') {
        if (user.role !== 'superadmin') {
          fail(403,'Superadmin access required.');
        }

        limit(`email:${user.id}`);

        const body = await json(req);
        const email = normEmail(body.newEmail);

        if (!validEmail(email)) {
          fail(400,'Enter a valid email address.');
        }

        if (email === user.email) {
          fail(400,'Choose a different email address.');
        }

        if (typeof body.currentPassword !== 'string' || !body.currentPassword || body.currentPassword.length > 128) {
          fail(400,'Enter your current password.');
        }

        if (!await verify(body.currentPassword,user.password)) {
          fail(400,'Current password is incorrect.');
        }

        transaction(() => {
          const current = session(req);

          if (!current || current.user.id !== user.id || current.user.role !== 'superadmin' || current.user.must_change || current.user.password !== user.password || current.user.email !== user.email) {
            fail(401,'Please sign in again.');
          }

          if (db.prepare('SELECT id FROM users WHERE email=? AND id<>?').get(email,user.id)) {
            fail(409,'Email already exists or belongs to a deleted account.');
          }

          db.prepare('UPDATE users SET email=? WHERE id=?')
            .run(email,user.id);

          db.prepare('DELETE FROM sessions WHERE user_id=?')
            .run(user.id);

          audit(user.id,'email changed',user.id);
        });

        attempts.delete(`email:${user.id}`);

        cookie(res,'',0);

        return send(res,200,{
          ok:true
        });
      }

      if (route === '/api/apps' && method === 'GET') {
        const allowed = permissions(user);

        return send(res,200,{
          apps:apps.filter(a => allowed.includes(a.id))
            .map(({url,...a}) => ({
              ...a,
              configured:!!url
            }))
        });
      }

      const launch = route.match(/^\/api\/apps\/(ceo|hr|tender|project)\/launch$/);

      if (launch && method === 'POST') {
        if (!permissions(user).includes(launch[1])) {
          fail(403,'Application access denied.');
        }

        const app = apps.find(a => a.id === launch[1]);

        if (!app.url) {
          fail(409,'Application link has not been configured.');
        }

        audit(user.id,`launch:${app.id}`);

        return send(res,200,{
          url:app.url
        });
      }

      if (route.startsWith('/api/admin/') && user.role !== 'superadmin') {
        fail(403,'Superadmin access required.');
      }

      if (route === '/api/admin/users' && method === 'GET') {
        return send(res,200,{
          users:db.prepare('SELECT * FROM users WHERE deleted_at IS NULL ORDER BY id')
            .all()
            .map(safeUser)
        });
      }

      if (route === '/api/admin/users' && method === 'POST') {
        const body = await json(req);
        const value = validateUser(body,true);
        const hash = await passwordHash(body.password);

        if (db.prepare('SELECT id FROM users WHERE email=?').get(value.email)) {
          fail(409,'Email already exists or belongs to a deleted account.');
        }

        const id = transaction(() => {
          const result = db.prepare("INSERT INTO users(name,email,password,role,active) VALUES(?,?,?,'employee',?)")
            .run(value.name,value.email,hash,value.active);

          const id = Number(result.lastInsertRowid);

          assign(id,value.permissions);

          audit(user.id,'account created',id);

          return id;
        });

        return send(res,201,{
          user:safeUser(db.prepare('SELECT * FROM users WHERE id=?').get(id))
        });
      }

      const edit = route.match(/^\/api\/admin\/users\/(\d+)$/);

      if (edit && method === 'PATCH') {
        const id = Number(edit[1]);

        const target = db.prepare('SELECT * FROM users WHERE id=? AND deleted_at IS NULL').get(id);

        if (!target) {
          fail(404,'User not found.');
        }

        if (target.role !== 'employee') {
          fail(403,'The bootstrap administrator cannot be edited here.');
        }

        const body = await json(req);
        const value = validateUser(body,false);

        if (db.prepare('SELECT id FROM users WHERE email=? AND id<>?').get(value.email,id)) {
          fail(409,'Email already exists.');
        }

        let hash = null;

        if (body.password) {
          if (!validPassword(body.password)) {
            fail(400,'Use a password between 12 and 128 characters.');
          }

          hash = await passwordHash(body.password);
        }

        transaction(() => {
          const updated = db.prepare('UPDATE users SET name=?,email=?,active=? WHERE id=? AND deleted_at IS NULL')
            .run(value.name,value.email,value.active,id);

          if (!updated.changes) {
            fail(404,'User not found.');
          }

          assign(id,value.permissions);

          if (hash) {
            db.prepare('UPDATE users SET password=?,must_change=1 WHERE id=?').run(hash,id);
          }

          if (!value.active || hash) {
            db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);
          }

          audit(user.id,'account updated',id);
        });

        return send(res,200,{
          user:safeUser(db.prepare('SELECT * FROM users WHERE id=?').get(id))
        });
      }

      if (edit && method === 'DELETE') {
        const id = Number(edit[1]);

        const target = db.prepare('SELECT * FROM users WHERE id=? AND deleted_at IS NULL').get(id);

        if (!target) {
          fail(404,'User not found.');
        }

        if (target.id === user.id || target.role !== 'employee') {
          fail(403,'Superadmin accounts are protected.');
        }

        transaction(() => {
          const result = db.prepare('UPDATE users SET active=0, deleted_at=CURRENT_TIMESTAMP WHERE id=? AND deleted_at IS NULL')
            .run(id);

          if (!result.changes) {
            fail(404,'User not found.');
          }

          db.prepare('DELETE FROM sessions WHERE user_id=?').run(id);

          db.prepare('DELETE FROM permissions WHERE user_id=?').run(id);

          audit(user.id,'account deleted',id);
        });

        return send(res,200,{
          ok:true
        });
      }

      if (route === '/api/admin/audit' && method === 'GET') {
        return send(res,200,{
          events:db.prepare('SELECT a.action,a.created_at AS createdAt,u.name AS actor,t.name AS target FROM audit a LEFT JOIN users u ON a.actor=u.id LEFT JOIN users t ON a.target=t.id ORDER BY a.id DESC LIMIT 50').all()
        });
      }

      fail(404,'Not found.');
    } catch (error) {
      if (!error.status) {
        console.error(error);
      }

      if (!res.headersSent) {
        send(res,error.status || 500,{
          error:error.status ? error.message : 'Unexpected server error.'
        });
      } else {
        res.end();
      }
    }
  });

  server.requestTimeout = 15000;

  server.listen(port,host,() => {
    console.log(`CAPSA 360° running at http://${host}:${port}`);
  });
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
