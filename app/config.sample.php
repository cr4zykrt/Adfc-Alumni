<?php
/*
  Copy this file to  app/config.php  and fill in your own values.
  config.php holds secrets: never share it and never put it on GitHub.
*/
return [
    // true on your own computer (shows details at /api/health), false on the real website
    'debug' => true,

    // Database login (server IP, username, password): app/connect.php. Edit that file, not this one.

    // Signs login tokens and hashes verification codes. Use a long random text (40+ characters).
    'secret' => 'CHANGE-ME-to-a-long-random-text-of-at-least-40-characters',

    // People with these emails become administrators (their email is always verified first)
    'admin_emails' => [
        // 'your.admin@gmail.com',
    ],
// Live chat (Firebase): the service-account key from Firebase console > Project settings > Service accounts.
// Keep it only in app/config.php on the server. Never share it.
'firebase' => [
    'client_email' => '',
    'private_key'  => '',
],

];
