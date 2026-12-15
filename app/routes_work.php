<?php
/* Work history: alumni manage their own entries; admins can read anyone's. */

function work_rows(int $pk): array
{
    $rows = q_all('SELECT id, status, job_title, company, industry, start_year, end_year
                   FROM alumni_work_history WHERE user_id = ? ORDER BY start_year DESC, id DESC', [$pk]);
    return array_map(function ($r) {
        return ['id' => (int) $r['id'], 'status' => $r['status'], 'title' => $r['job_title'],
                'company' => $r['company'], 'industry' => $r['industry'],
                'start' => (int) $r['start_year'], 'end' => $r['end_year'] === null ? null : (int) $r['end_year']];
    }, $rows);
}

/* the newest entry becomes the member's "current" status, so the directory and charts stay correct */
function sync_current_job(int $pk): void
{
        q('UPDATE alumni_profiles SET profile_updated_at = ? WHERE user_id = ?', [gmdate('Y-m-d H:i:s'), $pk]);   // adding, editing or deleting work counts as updating
    $r = q_one('SELECT status, job_title, company, industry FROM alumni_work_history WHERE user_id = ?
                ORDER BY (end_year IS NULL) DESC, end_year DESC, start_year DESC, id DESC LIMIT 1', [$pk]);
    if (!$r) {   // no entries left: clear the current status so the directory and charts do not keep old data
    q('UPDATE alumni_profiles SET career_status = NULL, job_title = ?, company = ?, industry = ?, updated_at = ? WHERE user_id = ?',
      ['', '', '', gmdate('Y-m-d H:i:s'), $pk]);
    return;
}
    q('UPDATE alumni_profiles SET career_status = ?, job_title = ?, company = ?, industry = ?, updated_at = ? WHERE user_id = ?',
      [$r['status'], $r['job_title'], $r['company'], $r['industry'], gmdate('Y-m-d H:i:s'), $pk]);
}

function read_work(array $b): array
{
    $bad = function ($m) { return new HttpError(400, $m); };
    $status = isset($b['status']) && is_string($b['status']) ? $b['status'] : '';
    if (!in_array($status, ['Employed', 'Unemployed', 'Further Studies'], true)) { throw $bad('Choose a valid status.'); }
    $get = function ($k) use ($b) { return isset($b[$k]) && is_string($b[$k]) ? trim($b[$k]) : ''; };
    $title = $get('title'); $company = $get('company'); $industry = $get('industry');
    if (!is_str($title, 0, 100) || !is_str($company, 0, 100) || !is_str($industry, 0, 60)) { throw $bad('One of the fields is too long.'); }
    if ($status !== 'Unemployed' && ($title === '' || $company === '')) { throw $bad('Please fill in the position/course and the company/school.'); }
    if ($status === 'Unemployed') { $title = ''; $company = ''; $industry = ''; }

    $s = isset($b['start']) ? $b['start'] : null;
    if (!is_int($s) || $s < 1950 || $s > 2100) { throw $bad('Enter a valid start year.'); }
    $e = array_key_exists('end', $b) ? $b['end'] : null;
    if ($e !== null && (!is_int($e) || $e < $s || $e > 2100)) { throw $bad('The end year cannot be before the start year.'); }
    return ['status' => $status, 'title' => $title, 'company' => $company, 'industry' => $industry, 'start' => $s, 'end' => $e];
}

route('GET', '/me/work-history', function ($ctx) {
    $a = authenticate(); need_profile($a);
    return work_rows((int) $a['row']['pk']);
});

route('POST', '/me/work-history', function ($ctx) {
    $a = authenticate(); need_profile($a);
    $pk = (int) $a['row']['pk'];
    $w = read_work($ctx['body']);
    if ((int) q_val('SELECT COUNT(*) FROM alumni_work_history WHERE user_id = ?', [$pk]) >= 50) { throw new HttpError(400, 'You have too many entries.'); }
    // the same entry sent again (for example replayed by the offline queue) is ignored
if (q_val('SELECT 1 FROM alumni_work_history WHERE user_id = ? AND status = ? AND job_title = ? AND company = ? AND industry = ? AND start_year = ? AND end_year <=> ?',
          [$pk, $w['status'], $w['title'], $w['company'], $w['industry'], $w['start'], $w['end']])) { return ['ok' => true]; }
    q('INSERT INTO alumni_work_history (user_id, status, job_title, company, industry, start_year, end_year, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [$pk, $w['status'], $w['title'], $w['company'], $w['industry'], $w['start'], $w['end'], gmdate('Y-m-d H:i:s')]);
    sync_current_job($pk);
    return ['ok' => true];
});

route('PATCH', '/me/work-history/:id', function ($ctx) {
    $a = authenticate(); need_profile($a);
    $pk = (int) $a['row']['pk'];
    if (!q_one('SELECT id FROM alumni_work_history WHERE id = ? AND user_id = ?', [(int) $ctx['params']['id'], $pk])) { throw new HttpError(404, 'Entry not found.'); }
    $w = read_work($ctx['body']);
    q('UPDATE alumni_work_history SET status = ?, job_title = ?, company = ?, industry = ?, start_year = ?, end_year = ? WHERE id = ? AND user_id = ?',
      [$w['status'], $w['title'], $w['company'], $w['industry'], $w['start'], $w['end'], (int) $ctx['params']['id'], $pk]);
    sync_current_job($pk);
    return ['ok' => true];
});

route('DELETE', '/me/work-history/:id', function ($ctx) {
    $a = authenticate(); need_profile($a);
    $pk = (int) $a['row']['pk'];
    q('DELETE FROM alumni_work_history WHERE id = ? AND user_id = ?', [(int) $ctx['params']['id'], $pk]);
    sync_current_job($pk);
    return ['ok' => true];
});

/* admin: anyone's history */
route('GET', '/admin/alumni/:id/work-history', function ($ctx) {
    $a = authenticate(); need_admin($a);
    $t = q_one(user_select() . ' WHERE u.user_uid = ?', [$ctx['params']['id']]);
    if (!$t) { throw new HttpError(404, 'Member not found.'); }
    return work_rows((int) $t['pk']);
});