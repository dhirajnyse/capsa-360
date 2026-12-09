
const $ = id => document.getElementById(id);

const appNames = {
  ceo:'CEO',
  hr:'HR',
  tender:'Tender',
  project:'Projects'
};

const viewNames = {
  overview:'Overview',
  applications:'Applications',
  users:'User management',
  audit:'Activity log',
  settings:'Settings'
};

const icons = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  apps:'<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M3 9h18M9 9v12"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.9"/><circle cx="10" cy="7" r="4"/><path d="M17 3.2a4 4 0 0 1 0 7.6"/>',
  activity:'<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/><circle cx="12" cy="12" r="8"/>',
  logout:'<path d="M10 17l5-5-5-5m5 5H3m10-9h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  shield:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11zM9 12l2 2 4-4"/>',
  check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  ceo:'<path d="M3 3v18h18M7 15l4-4 4 2 6-7m-5 0h5v5"/>',
  hr:'<circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5v1"/>',
  tender:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h6"/>',
  project:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4m8-4v4M3 10h18m-13 5 2 2 5-5"/>'
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.apps}</svg>`;
}

document.querySelectorAll('[data-icon]').forEach(e => {
  e.innerHTML = icon(e.dataset.icon);
});

let user = null;
let apps = [];
let users = [];
let editing = null;
let currentView = 'overview';
let toastTimer;

const emailPanel = document.createElement('div');

emailPanel.id = 'email-panel';
emailPanel.hidden = true;

emailPanel.innerHTML = `
  <div class="section-heading">
    <h2>Change email address</h2>
  </div>
  <p class="muted">
    Update your superadmin login email. You will need to sign in again using the new address.
  </p>
  <form id="change-email">
    <label for="current-email">Current email address</label>
    <input id="current-email" type="email" autocomplete="username" readonly>
    <label for="new-email">New email address</label>
    <input id="new-email" type="email" required maxlength="254">
    <label for="email-password">Current password</label>
    <input id="email-password" type="password" autocomplete="current-password" required maxlength="128">
    <p id="email-error" class="error" role="alert" hidden></p>
    <button class="primary" type="submit">Update email address</button>
  </form>
`;

$('change-password').insertAdjacentElement('afterend',emailPanel);

function syncEmailPanel() {
  emailPanel.hidden = !user || user.role !== 'superadmin' || user.mustChange;

  $('change-email').reset();

  $('current-email').value = user?.email || '';

  showError('email-error');
}

function element(tag,cls,value) {
  const e = document.createElement(tag);

  if (cls) {
    e.className = cls;
  }

  if (value !== undefined) {
    e.textContent = value;
  }

  return e;
}

function notify(message,error = false) {
  const t = $('toast');

  t.textContent = message;

  t.classList.toggle('error-toast',error);

  t.hidden = false;

  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => {
    t.hidden = true;
  },4500);
}

function showError(id,message = '') {
  const el = $(id);

  el.textContent = message;
  el.hidden = !message;
}

async function api(url,method = 'GET',body) {
  const options = {
    method,
    credentials:'same-origin',
    headers:{
      'X-CAPSA-Request':'1'
    }
  };

  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';

    options.body = JSON.stringify(body);
  }

  const response = await fetch(url,options);

  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data.error || 'Request failed.');

    error.status = response.status;

    throw error;
  }

  return data;
}

function handle(error) {
  if (error.status === 401) {
    showLogin();

    notify('Please sign in again.',true);
  } else {
    notify(error.message,true);
  }
}

function showLogin() {
  user = null;
  apps = [];
  users = [];
  editing = null;
  currentView = 'overview';

  if ($('user-dialog').open) {
    $('user-dialog').close();
  }

  $('portal').hidden = true;
  $('login').hidden = false;

  $('login-form').reset();
  $('change-password').reset();

  syncEmailPanel();

  showError('login-error');

  $('password').type = 'password';

  $('toggle-password').textContent = 'Show';
}

function initials(name) {
  return name.trim()
    .split(/\s+/)
    .slice(0,2)
    .map(part => part[0].toUpperCase())
    .join('');
}

async function enterPortal(nextUser) {
  user = nextUser;

  syncEmailPanel();

  $('login').hidden = true;
  $('portal').hidden = false;

  $('profile-name').textContent = user.name;

  $('profile-role').textContent = user.role === 'superadmin'
    ? 'Superadmin'
    : 'Employee';

  $('avatar').textContent = initials(user.name);

  $('welcome').textContent = `Welcome, ${user.name.split(' ')[0]}.`;

  $('admin-nav').hidden = user.role !== 'superadmin' || user.mustChange;

  $('explore').disabled = user.mustChange;

  document.querySelectorAll('[data-view]').forEach(b => {
    b.disabled = user.mustChange && b.dataset.view !== 'settings';
  });

  $('password-message').textContent = user.mustChange
    ? 'Change your temporary password before accessing your workspace.'
    : 'Use a strong password of at least 12 characters.';

  if (user.mustChange) {
    await navigate('settings');

    return;
  }

  await loadApps();

  await navigate('overview');
}

function makeCard(app) {
  const card = element('article','app-card');
  const top = element('div','app-card-top');
  const symbol = element('div','app-icon');

  symbol.innerHTML = icon(app.id);

  top.append(
    symbol,
    element('span','app-tag',app.tag)
  );

  card.append(
    top,
    element('h3','',app.name),
    element('p','',app.description)
  );

  const button = element('button','primary');

  button.type = 'button';

  button.append(
    element('span','',app.configured ? 'Launch application' : 'Not configured'),
    element('span','','↗')
  );

  button.disabled = !app.configured;

  button.addEventListener('click',() => {
    launch(app.id);
  });

  card.append(button);

  return card;
}

function renderApps() {
  for (const id of ['overview-apps','all-apps']) {
    const grid = $(id);

    grid.replaceChildren();

    if (!apps.length) {
      grid.append(
        element('div','empty','No applications assigned. Contact your CAPSA administrator.')
      );
    } else {
      apps.forEach(app => {
        grid.append(makeCard(app));
      });
    }
  }

  $('access-count').textContent = String(apps.length).padStart(2,'0');

  $('overview-count').textContent = `${apps.length} assigned`;
}

async function loadApps() {
  apps = (await api('/api/apps')).apps;

  renderApps();
}

async function launch(id) {
  const tab = window.open('about:blank','_blank');

  if (tab) {
    tab.opener = null;
  }

  try {
    const data = await api(`/api/apps/${id}/launch`,'POST');

    if (tab) {
      tab.location.replace(data.url);
    } else {
      window.location.assign(data.url);
    }
  } catch (error) {
    if (tab) {
      tab.close();
    }

    handle(error);
  }
}

async function navigate(view) {
  if (!user) {
    return;
  }

  if (user.mustChange) {
    view = 'settings';
  }

  if (['users','audit'].includes(view) && user.role !== 'superadmin') {
    return;
  }

  currentView = view;

  document.querySelectorAll('.view').forEach(v => {
    v.hidden = v.id !== `view-${view}`;
  });

  document.querySelectorAll('[data-view]').forEach(b => {
    b.classList.toggle('active',b.dataset.view === view);

    if (b.dataset.view === view) {
      b.setAttribute('aria-current','page');
    } else {
      b.removeAttribute('aria-current');
    }
  });

  $('page-title').textContent = viewNames[view];

  $('sidebar').classList.remove('open');

  try {
    if (view === 'users') {
      await loadUsers();
    }

    if (view === 'audit') {
      await loadAudit();
    }

    if (view === 'applications') {
      await loadApps();
    }
  } catch (error) {
    handle(error);
  }
}

async function loadUsers() {
  users = (await api('/api/admin/users')).users;

  renderUsers();
}

function renderUsers() {
  const term = $('user-search').value.trim().toLowerCase();

  const filtered = users.filter(u =>
    `${u.name} ${u.email}`.toLowerCase().includes(term)
  );

  const rows = $('user-rows');

  rows.replaceChildren();

  $('user-count').textContent = `${filtered.length} account${filtered.length === 1 ? '' : 's'}`;

  for (const u of filtered) {
    const tr = element('tr');

    const person = element('td');

    person.append(
      element('strong','',u.name),
      element('small','',u.email)
    );

    const role = element(
      'td',
      '',
      u.role === 'superadmin' ? 'Superadmin' : 'Employee'
    );

    const access = element('td');

    if (u.permissions.length) {
      u.permissions.forEach(p => {
        access.append(
          element('span','chip',appNames[p] || p)
        );
      });
    } else {
      access.textContent = 'None';
    }

    const status = element(
      'td',
      u.active ? 'status-on' : 'status-off',
      u.active ? 'Active' : 'Disabled'
    );

    const action = element('td');

    if (u.role === 'employee') {
      const editButton = element('button','secondary','Edit');

      editButton.type = 'button';

      editButton.addEventListener('click',() => {
        openUser(u);
      });

      const deleteButton = element(
        'button',
        'secondary status-off',
        'Delete'
      );

      deleteButton.type = 'button';

      deleteButton.addEventListener('click',() => {
        deleteUser(u,deleteButton);
      });

      action.append(
        editButton,
        document.createTextNode(' '),
        deleteButton
      );
    } else {
      action.textContent = 'Protected';
    }

    tr.append(
      person,
      role,
      access,
      status,
      action
    );

    rows.append(tr);
  }

  if (!filtered.length) {
    const row = element('tr');

    const td = element('td','muted','No accounts found.');

    td.colSpan = 5;

    row.append(td);

    rows.append(row);
  }
}

async function deleteUser(target,button) {
  const confirmed = window.confirm(
    `Delete ${target.name} (${target.email})? This will revoke portal access and remove the account from the user list. Its activity history will be retained.`
  );

  if (!confirmed) {
    return;
  }

  button.disabled = true;

  try {
    await api(`/api/admin/users/${target.id}`,'DELETE');

    notify('Account deleted.');

    await loadUsers();
  } catch (error) {
    handle(error);
  } finally {
    button.disabled = false;
  }
}

function openUser(target = null) {
  editing = target?.id || null;

  $('user-form').reset();

  $('dialog-title').textContent = editing
    ? 'Edit user'
    : 'Create user';

  $('user-name').value = target?.name || '';

  $('user-email').value = target?.email || '';

  $('user-password').required = !editing;

  $('user-password-label').textContent = editing
    ? 'Reset temporary password (optional)'
    : 'Temporary password';

  $('user-active').checked = target?.active ?? true;

  document.querySelectorAll('[name=permission]').forEach(e => {
    e.checked = target?.permissions.includes(e.value) || false;
  });

  showError('user-error');

  $('user-dialog').showModal();
}

async function loadAudit() {
  const data = await api('/api/admin/audit');

  const rows = $('audit-rows');

  rows.replaceChildren();

  for (const event of data.events) {
    const tr = element('tr');

    const date = new Date(
      event.createdAt.replace(' ','T') + 'Z'
    );

    const action = event.action.startsWith('launch:')
      ? `Launched ${appNames[event.action.split(':')[1]] || 'application'}`
      : event.action;

    for (const value of [
      date.toLocaleString(),
      event.actor || 'System',
      action,
      event.target || '—'
    ]) {
      tr.append(element('td','',value));
    }

    rows.append(tr);
  }

  if (!data.events.length) {
    const row = element('tr');

    const td = element('td','muted','No activity yet.');

    td.colSpan = 4;

    row.append(td);

    rows.append(row);
  }
}

function busy(form,state) {
  form.querySelectorAll('button[type=submit]').forEach(b => {
    b.disabled = state;
  });
}

$('login-form').addEventListener('submit',async e => {
  e.preventDefault();

  showError('login-error');

  busy(e.target,true);

  try {
    const result = await api('/api/login','POST',{
      email:$('email').value,
      password:$('password').value
    });

    $('password').value = '';

    await enterPortal(result.user);
  } catch (error) {
    showError('login-error',error.message);

    if (user) {
      handle(error);
    }
  } finally {
    busy(e.target,false);
  }
});

$('toggle-password').addEventListener('click',() => {
  const p = $('password');

  const show = p.type === 'password';

  p.type = show ? 'text' : 'password';

  $('toggle-password').textContent = show
    ? 'Hide'
    : 'Show';
});

$('navigation').addEventListener('click',e => {
  const button = e.target.closest('[data-view]');

  if (button && !button.disabled) {
    navigate(button.dataset.view);
  }
});

$('explore').addEventListener('click',() => {
  navigate('applications');
});

$('menu').addEventListener('click',() => {
  $('sidebar').classList.toggle('open');
});

$('logout').addEventListener('click',async () => {
  try {
    await api('/api/logout','POST');

    showLogin();
  } catch (error) {
    handle(error);
  }
});

$('add-user').addEventListener('click',() => {
  openUser();
});

$('close-dialog').addEventListener('click',() => {
  $('user-dialog').close();
});

$('cancel-dialog').addEventListener('click',() => {
  $('user-dialog').close();
});

$('user-search').addEventListener('input',renderUsers);

$('refresh-audit').addEventListener('click',() => {
  loadAudit().catch(handle);
});

$('user-form').addEventListener('submit',async e => {
  e.preventDefault();

  showError('user-error');

  busy(e.target,true);

  const payload = {
    name:$('user-name').value,
    email:$('user-email').value,
    password:$('user-password').value,
    active:$('user-active').checked,
    permissions:[
      ...document.querySelectorAll('[name=permission]:checked')
    ].map(e => e.value)
  };

  try {
    await api(
      editing
        ? `/api/admin/users/${editing}`
        : '/api/admin/users',
      editing ? 'PATCH' : 'POST',
      payload
    );

    $('user-dialog').close();

    $('user-form').reset();

    notify(editing ? 'Account updated.' : 'Account created.');

    await loadUsers();
  } catch (error) {
    if (error.status === 401) {
      handle(error);
    } else if ($('user-dialog').open) {
      showError('user-error',error.message);
    } else {
      handle(error);
    }
  } finally {
    busy(e.target,false);
  }
});

$('change-password').addEventListener('submit',async e => {
  e.preventDefault();

  if ($('new-password').value !== $('confirm-password').value) {
    notify('New passwords do not match.',true);

    return;
  }

  busy(e.target,true);

  try {
    const result = await api('/api/password','POST',{
      currentPassword:$('current-password').value,
      newPassword:$('new-password').value
    });

    const wasTemporary = user.mustChange;

    e.target.reset();

    if (wasTemporary) {
      await enterPortal(result.user);
    } else {
      user = result.user;
    }

    notify('Password updated.');
  } catch (error) {
    handle(error);
  } finally {
    busy(e.target,false);
  }
});

$('change-email').addEventListener('submit',async e => {
  e.preventDefault();

  showError('email-error');

  const newEmail = $('new-email').value.trim().toLowerCase();

  const confirmed = window.confirm(
    `Change your login email to ${newEmail}? You will be signed out of all portal sessions.`
  );

  if (!confirmed) {
    return;
  }

  busy(e.target,true);

  try {
    await api('/api/email','POST',{
      newEmail,
      currentPassword:$('email-password').value
    });

    showLogin();

    $('email').value = newEmail;

    notify('Email updated. Sign in with your new email.');
  } catch (error) {
    $('email-password').value = '';

    if (error.status === 401) {
      handle(error);
    } else {
      showError('email-error',error.message);
    }
  } finally {
    busy(e.target,false);
  }
});

(async () => {
  try {
    const result = await api('/api/me');

    await enterPortal(result.user);
  } catch (error) {
    showLogin();

    if (error.status !== 401) {
      notify('Could not connect to the portal. Check the server.',true);
    }
  }
})();
