# CAPSA 360°

Phase 1 enterprise application launcher and account administration portal. All source code is included. No npm dependencies are required. Node.js 24 LTS is recommended; Node.js 22.13+ is also supported.

## Start locally in VS Code (Windows PowerShell)

1. Extract the ZIP and open the `capsa-360` folder in VS Code.
2. Open Terminal > New Terminal. Run `node -v` to verify Node.js.
3. Run `Copy-Item .env.example .env`.
4. Open `.env`. Set `ADMIN_EMAIL` to your authorized administrator email and `ADMIN_PASSWORD` to a unique temporary password of at least 12 characters. Do not share or commit this file.
5. Run `npm start` (or `node --env-file=.env server.js` if PowerShell blocks npm scripts).
6. Open http://127.0.0.1:3000 and sign in. Change the temporary password when prompted.
7. Go to User management > Create user to assign app permissions. Employees must change their temporary password on first sign-in.

The three application links are set in `.env.example`. The Oracle APEX URL omits the session parameter; confirm the permanent login URL with the app owner. The supplied CAPSA logo is included as `public/assets/CapsaLogo.png` and is used on the login page, dashboard and browser favicon.

SQLite creates `data/portal.sqlite` automatically. Keep the data folder private and back it up safely. The initial admin is created only once; changing the bootstrap password in `.env` does not reset the existing account. Remove the temporary bootstrap password from `.env` after setup, retaining the file and other configuration.

## Scope and limitations

This is a local development prototype, not a production deployment. The portal controls access to its launcher only; direct access to each external application must be enforced by that application. Single sign-on and app-internal roles are not implemented. The superadmin can create and manage employee accounts; additional superadmins are not managed through the interface. The activity log shows portal actions, not activity inside the linked applications. Use dummy accounts for testing and do not enter real employee data until authorized and reviewed by CAPSA IT.

Before production: arrange HTTPS behind a trusted reverse proxy, set `NODE_ENV=production`, configure safe hosting and proxy access, secure database storage and backups, review privacy and authorization, establish administrator recovery, and review rate limiting, monitoring, and security controls. The current in-memory rate limiter is designed for one local instance. Plan SSO with the application owners using a shared identity provider and supported protocols.
