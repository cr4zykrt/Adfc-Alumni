# ADFC Alumni Portal

A web portal for the alumni of Asian Development Foundation College (ADFC). Graduates log in with their student number, find each other in a directory, update their employment status, and take part in a live chat and discussion boards. Administrators approve members and moderate the community.

The portal is part of the ADFC OneCampus platform and runs entirely on a local server, so **no internet connection is required**.

![Login](docs/screenshots/01-login.png)

## Features

- **Student-number login:** graduates sign in with only their student number. Administrators sign in with email and password.
- **Approval workflow:** students who have not graduated yet can sign in but stay *Pending* until an administrator approves or declines them.
- **Alumni directory:** search by name, job, company, industry, graduation year or program.
- **Graduate tracer:** members update their employment status and work history, and charts show employment by status, batch year and industry.
- **Live chat:** a group chat for approved members with replies, emoji, photos and unsend. Messages are stored in MySQL and refresh every 2 seconds.
- **Discussion boards:** topic posts with likes, comments, replies, edit history and notifications.
- **Announcements and events:** pinned announcements and events with RSVP.
- **Admin dashboard:** approve, decline or remove members, answer support messages, and export the alumni list and event attendees to Excel.
- **Moderation:** live chat and post moderation panels. Admins can mute a member from **posting** (new posts, chat, pins, event proposals) and **commenting** separately, or both, with an optional reason the member can see.
- **Offline fallback:** the site opens from the browser cache, and changes made while the server is unreachable are sent once it is back.

## Screenshots

### Member pages

**Overview**
![Overview](docs/screenshots/02-overview.png)

**My Profile**
![My Profile](docs/screenshots/03-my-profile.png)

**Tracer Hub**
![Tracer Hub](docs/screenshots/05-tracer-hub.png)

**Community: live chat**
![Live chat](docs/screenshots/06-community-chat.png)

**Community: discussion boards**
![Discussion boards](docs/screenshots/07-community-boards.png)

**Community: events**
![Events](docs/screenshots/08-community-events.png)

**Directory**
![Directory](docs/screenshots/09-directory.png)

### Admin pages

**Dashboard**
![Admin dashboard](docs/screenshots/10-admin-dashboard.png)

**Alumni Accounts** (approve or decline, with Graduated / Still studying badge)
![Alumni Accounts](docs/screenshots/11-admin-alumni-accounts.png)

**Graduates**
![Graduates](docs/screenshots/12-admin-graduates.png)

**Batches**
![Batches](docs/screenshots/13-admin-batches.png)

**Chat moderation**
![Chat moderation](docs/screenshots/14-admin-chat.png)

**Post moderation** (mute posting and commenting separately)
![Post moderation](docs/screenshots/15-admin-posts.png)

**Pins**
![Pins](docs/screenshots/16-admin-pins.png)

**Events**
![Events](docs/screenshots/17-admin-events.png)

**Support**
![Support](docs/screenshots/18-admin-support.png)

**Activity log**
![Activity log](docs/screenshots/19-admin-activity.png)

## Tech stack

- **Front end:** HTML, CSS and vanilla JavaScript, Chart.js and Lucide icons (bundled locally)
- **Back end:** PHP 7.4+ REST API with MySQL / MariaDB (PDO)
- **Offline support:** service worker
- **Server:** Apache (XAMPP)

## Project structure

```
index.html                    single-page front end
main.js                       page behaviour
api.js                        API client and offline queue
sw.js                         service worker
style.css                     styles
.htaccess                     Apache rules (protected folders, caching, security headers)
adfc_onecampus_alumni.sql     alumni database tables (import into your own database) setup-connect.php             browser form that writes app/connect.php
api/index.php                 API entry point (and /api/health)
app/
  connect.php                 database credentials (not committed)
  config.sample.php           template for config.php
  routes_*.php                API routes
docs/screenshots/             README images
img/  vendor/                 images, fonts and libraries
```

## Database

The portal was built on top of the ADFC OneCampus campus database, so it **reads** people, programs and enrollments from existing campus tables and **adds its own** `alumni_*` tables next to them. In your own copy you can use any database name and either plug into your existing school database or create the base tables yourself (see [Installation](#installation)).

| Data | Table |
|---|---|
| Student number and record status | `students` |
| Names and portal accounts | `users` |
| Program and batch year | `enrollments`, `programs`, `academic_periods` |
| Admin activity log | `activity_logs` (module code `alumni`) |
| Graduation year, job, approval, role | `alumni_profiles` |
| Work history, boards, notifications | `alumni_work_history`, `alumni_board_*`, `alumni_notifications` |
| Chat, mutes, support | `alumni_chat_messages`, `alumni_mutes`, `alumni_support_*` (created automatically) |

`alumni_mutes` has two switches per member, `no_post` and `no_comment`. If the table already exists from an older version, the two columns are added automatically the first time the portal runs. Existing mutes stay full mutes.

## Installation

This project is meant to be used as a **base for your own alumni portal**. You run it on your own computer with your own database; nothing connects to the original ADFC data.

### Requirements

- Apache, PHP 7.4+ (with `pdo_mysql`) and MySQL / MariaDB. [XAMPP](https://www.apachefriends.org/) includes all three.
- A database that has the base campus tables listed below.

### Setup

1. **Get the project.** Clone it or download the ZIP, then place the folder in your web root (for XAMPP, `C:\xampp\htdocs`). You can rename the folder; use that name in the URLs below.
   ```
   git clone https://github.com/cr4zykrt/Adfc-Alumni.git
   ```
2. **Start Apache and MySQL** in the XAMPP Control Panel.
3. **Create your own database** in phpMyAdmin (for example `alumni_portal`, utf8mb4). Use any name you like.
4. **Make sure the base campus tables exist** in that database (see the list below). If you already have a school or student system, import it here or point the portal at it. If you do not, create these tables yourself, or change the queries in `app/routes_accounts.php` to match your own tables.
5. **Import the alumni tables.** Select your database in phpMyAdmin and import `adfc_onecampus_alumni.sql`. This creates the `alumni_*` tables. Extra tables (chat, mutes, support, events, pins) are created automatically the first time they are used.
6. **Connect to your database.** Open `http://localhost/<your-folder>/setup-connect.php`, enter your host, database name, MySQL user and password, and save. The page tests the login first and then writes `app/connect.php`. It only works on the server PC. Delete `setup-connect.php` afterwards if you do not need it again.
7. **Create your settings file.** Copy `app/config.sample.php` to `app/config.php`, then set:
   - `secret`: a long random text (40+ characters)
   - `admin_emails`: the emails that should become administrators
   - `debug`: `true` while developing, `false` in production
8. **Open the site:** `http://localhost/<your-folder>/` and check `http://localhost/<your-folder>/api/health`.

### Base tables your database must provide

The portal reads these tables (main columns shown). Column names must match, or adjust the queries.

| Table | Columns the portal uses |
|---|---|
| `students` | `student_id`, `student_number`, `first_name`, `last_name`, `email`, `record_status` (`Graduated`) |
| `users` | `user_id`, `user_uid`, `student_id`, `email`, `full_name`, `password_hash`, `session_version`, `status` (`Active`) |
| `user_auth_credentials` | `user_id`, `credential_source` (`alumni`), `password_hash` |
| `programs` | `program_id`, `program_name` |
| `academic_periods` | `period_id`, `academic_year`, `semester` |
| `enrollments` | `student_id`, `program_id`, `period_id`, `enrollment_status` (`Confirmed`) |
| `activity_logs` | `log_id`, `module_code`, `admin_user_id`, `action`, `record_type`, `record_id`, `description`, `ip_address`, `created_at` |

### Signing in

- **Graduates:** enter your student number. A student whose `record_status` is `Graduated` is approved automatically and needs an active row in `users`.
- **Other students:** they can sign in and wait for admin approval.
- **Administrators:** add your email to `admin_emails` in `app/config.php`, make sure that email exists in `users` with a password, then sign in with email and password.

## Security

- `app/connect.php` and `app/config.php` contain secrets and are excluded by `.gitignore`. Never commit them.
- Do not commit database dumps. They contain personal data and password hashes.
- Set `'debug' => false` in `app/config.php` in production.
- `.htaccess` blocks web access to `app/` and to `.sql`, `.log` and `.env` files.
- Student-number login is intended for trusted networks. For public use, add a second check such as a birthdate or one-time code.
