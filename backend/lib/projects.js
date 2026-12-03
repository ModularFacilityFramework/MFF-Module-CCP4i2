// One CCP4i2 project per (MFF project, user), created in the user's own
// CCP4i2 through its Django API and listed in the MFF project as a Science
// item.

// CCP4i2 project names allow letters, digits, "_" and "-" only.
function ccp4i2Name(project) {
  const clean = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^[_-]+|[_-]+$/g, '');
  const parts = [];
  if (project.number && !project.is_personal) parts.push(clean(project.number));
  parts.push(clean(project.title));
  let name = parts.filter(Boolean).join('_').slice(0, 60).replace(/[_-]+$/, '');
  if (!name) name = `MFF_project_${project.id}`;
  if (!/^[A-Za-z0-9]/.test(name)) name = `P${name}`;
  return name;
}

function createProjects({ pool, servers, coreApi, moduleId, log = console }) {
  async function findRow(userId, mffProjectId) {
    let conn;
    try {
      conn = await pool.getConnection();
      const rows = await conn.query('SELECT * FROM ccp4i2_projects WHERE user_id = ? AND mff_project_id = ?', [userId, mffProjectId]);
      return rows[0] || null;
    } finally {
      if (conn) conn.release();
    }
  }

  async function saveRow(userId, mffProjectId, p) {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query(
        `INSERT INTO ccp4i2_projects (user_id, mff_project_id, ccp4i2_project_id, ccp4i2_uuid, name, directory, opened_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE ccp4i2_project_id = VALUES(ccp4i2_project_id), ccp4i2_uuid = VALUES(ccp4i2_uuid),
           name = VALUES(name), directory = VALUES(directory), opened_at = NOW()`,
        [userId, mffProjectId, p.id, p.uuid || null, p.name, p.directory || null]
      );
      const rows = await conn.query('SELECT * FROM ccp4i2_projects WHERE user_id = ? AND mff_project_id = ?', [userId, mffProjectId]);
      return rows[0];
    } finally {
      if (conn) conn.release();
    }
  }

  async function touch(id) {
    let conn;
    try {
      conn = await pool.getConnection();
      await conn.query('UPDATE ccp4i2_projects SET opened_at = NOW() WHERE id = ?', [id]);
    } catch {
      // not important
    } finally {
      if (conn) conn.release();
    }
  }

  async function registerItem(req, mffProjectId, row) {
    const r = await coreApi.callModule(req.headers.authorization, 'science', 'POST', `/external/projects/${mffProjectId}/items`, {
      body: {
        item_type: 'ccp4i2_project',
        item_id: `${req.user.id}:${row.ccp4i2_uuid || row.ccp4i2_project_id}`,
        title: `CCP4i2 project ${row.name}`,
        status: 'active',
        link: `/dashboard?tab=${moduleId}`
      }
    });
    if (!r.ok) log.error(`[ccp4i2] could not list the CCP4i2 project in MFF project ${mffProjectId}: ${r.status} ${r.error || ''}`);
  }

  // open(req, server, access) -> { ccp4i2ProjectId, name, created } or
  // { none: true, reason } when there is none and none may be made.
  async function open(req, server, access) {
    const user = req.user;
    const mffProjectId = Number(access.project_id);
    const row = await findRow(user.id, mffProjectId);
    if (row) {
      const r = await servers.djangoGet(server.port, server.token, `/api/ccp4i2/projects/${row.ccp4i2_project_id}/`);
      if (r.status === 200 && r.data && (!row.ccp4i2_uuid || String(r.data.uuid) === row.ccp4i2_uuid)) {
        await touch(row.id);
        return { ccp4i2ProjectId: Number(row.ccp4i2_project_id), name: r.data.name, created: false };
      }
      if (r.status !== 404 && r.status !== 200) throw new Error('Your CCP4i2 server did not answer about this project.');
      // Deleted inside CCP4i2 (or another database): make a new one below.
    }
    const project = access.project || {};
    if (!access.can_write || project.archived || project.is_template) {
      return {
        none: true,
        reason: !access.can_write ? 'You have read-only access to this project, so CCP4i2 cannot make a project for you here.'
          : project.archived ? 'This project is archived.' : 'The Project template only holds older work - choose another project.'
      };
    }
    const base = ccp4i2Name({ ...project, id: mffProjectId });
    const description = `MFF project ${project.number || mffProjectId}: ${project.title || ''}`.trim();
    let created = null;
    for (let n = 1; n <= 20 && !created; n += 1) {
      const name = n === 1 ? base : `${base}_${n}`;
      const r = await servers.djangoSend(server.port, server.token, 'POST', '/api/ccp4i2/projects/', { name, description });
      if (r.status === 201 || r.status === 200) {
        created = r.data;
      } else if (r.status === 400 && r.data && r.data.name && /already exists/i.test(String(r.data.name))) {
        continue;
      } else {
        throw new Error(`CCP4i2 did not create the project: ${typeof r.data === 'object' ? JSON.stringify(r.data).slice(0, 300) : r.error || r.status}`);
      }
    }
    if (!created) throw new Error('CCP4i2 did not create the project: every name tried is taken.');
    const saved = await saveRow(user.id, mffProjectId, created);
    await registerItem(req, mffProjectId, saved);
    return { ccp4i2ProjectId: Number(created.id), name: created.name, created: true };
  }

  return { open, findRow };
}

module.exports = { createProjects, ccp4i2Name };
