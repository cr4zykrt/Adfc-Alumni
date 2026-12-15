<?php
// Replace this placeholder with your subsystem. Keep the next two lines.
require __DIR__.'/../../core/bootstrap.php';
$meta = subsystem_meta(__DIR__);
page_start($meta['name']); ?>
<div class="card"><b>Under development</b>
<small>Group: <?= h($meta['group'] ?: 'unassigned') ?> · database: <code><?= h(DB_NAME) ?></code> (shared, already imported)</small>
<p>This is the placeholder for your subsystem. Your tables are already in the shared database and are listed under <code>"tables"</code> in subsystem.json. See INTEGRATION_GUIDE.txt in the main folder.</p></div>
<?php page_end();
