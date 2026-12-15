-- phpMyAdmin SQL Dump
-- version 5.2.3
-- https://www.phpmyadmin.net/
--
-- Host: 127.0.0.1
-- Generation Time: Nov 18, 2026 at 01:55 AM
-- Server version: 10.11.16-MariaDB
-- PHP Version: 8.3.36

SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
START TRANSACTION;
SET time_zone = "+00:00";


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;

--
-- Database: `adfc_onecampus`
--

-- --------------------------------------------------------

--
-- Table structure for table `alumni_admins`
--

CREATE TABLE IF NOT EXISTS `alumni_admins` (
  `admin_id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `email` varchar(120) NOT NULL,
  `full_name` varchar(100) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `status` enum('Active','Disabled') NOT NULL DEFAULT 'Active',
  `last_login` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`admin_id`),
  UNIQUE KEY `uq_alumni_admins_email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_admin_log`
--

CREATE TABLE IF NOT EXISTS `alumni_admin_log` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `admin_id` int(10) UNSIGNED DEFAULT NULL,
  `action` varchar(60) NOT NULL,
  `record_type` varchar(60) DEFAULT NULL,
  `record_id` int(10) UNSIGNED DEFAULT NULL,
  `description` varchar(255) DEFAULT NULL,
  `ip_address` varchar(45) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `ix_alumni_log_admin` (`admin_id`),
  KEY `ix_alumni_log_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_board_comments`
--

CREATE TABLE IF NOT EXISTS `alumni_board_comments` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `post_id` int(10) UNSIGNED NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  `parent_id` int(10) UNSIGNED DEFAULT NULL,
  `body` varchar(500) NOT NULL,
  `edited` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `ix_alumni_cmt_post` (`post_id`),
  KEY `fk_alumni_cmt_user` (`user_id`),
  KEY `fk_alumni_cmt_parent` (`parent_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_board_comment_edits`
--

CREATE TABLE IF NOT EXISTS `alumni_board_comment_edits` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `comment_id` int(10) UNSIGNED NOT NULL,
  `body` varchar(500) NOT NULL,
  `edited_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_alumni_cedit_cmt` (`comment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_board_likes`
--

CREATE TABLE IF NOT EXISTS `alumni_board_likes` (
  `post_id` int(10) UNSIGNED NOT NULL,
  `user_id` int(10) UNSIGNED NOT NULL,
  PRIMARY KEY (`post_id`,`user_id`),
  KEY `fk_alumni_like_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_board_posts`
--

CREATE TABLE IF NOT EXISTS `alumni_board_posts` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` int(10) UNSIGNED NOT NULL,
  `topic` varchar(40) NOT NULL,
  `title` varchar(120) NOT NULL,
  `body` varchar(2000) NOT NULL,
  `edited` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `ix_alumni_posts_created` (`created_at`),
  KEY `ix_alumni_posts_topic` (`topic`),
  KEY `fk_alumni_posts_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_board_post_edits`
--

CREATE TABLE IF NOT EXISTS `alumni_board_post_edits` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `post_id` int(10) UNSIGNED NOT NULL,
  `title` varchar(120) NOT NULL,
  `body` varchar(2000) NOT NULL,
  `edited_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_alumni_pedit_post` (`post_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_notifications`
--

CREATE TABLE IF NOT EXISTS `alumni_notifications` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` int(10) UNSIGNED NOT NULL,
  `actor_id` int(10) UNSIGNED NOT NULL,
  `type` varchar(10) NOT NULL,
  `post_id` int(10) UNSIGNED NOT NULL,
  `comment_id` int(10) UNSIGNED DEFAULT NULL,
  `is_read` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `ix_alumni_notif_user` (`user_id`,`is_read`),
  KEY `fk_alumni_notif_actor` (`actor_id`),
  KEY `fk_alumni_notif_post` (`post_id`),
  KEY `fk_alumni_notif_cmt` (`comment_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_profiles`
--

CREATE TABLE IF NOT EXISTS `alumni_profiles` (
  `user_id` int(10) UNSIGNED NOT NULL,
  `grad_year` smallint(5) UNSIGNED NOT NULL,
  `program_id` int(10) UNSIGNED NOT NULL,
  `career_status` enum('Employed','Unemployed','Further Studies') DEFAULT NULL,
  `job_title` varchar(100) NOT NULL DEFAULT '',
  `company` varchar(100) NOT NULL DEFAULT '',
  `industry` varchar(60) NOT NULL DEFAULT '',
  `role` enum('alumni','admin') NOT NULL DEFAULT 'alumni',
  `approval` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `reviewed_by` int(10) UNSIGNED DEFAULT NULL,
  `reviewed_at` datetime DEFAULT NULL,
  `last_seen` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`user_id`),
  KEY `ix_alumni_profiles_approval` (`approval`,`created_at`),
  KEY `ix_alumni_profiles_program` (`program_id`),
  KEY `ix_alumni_profiles_year` (`grad_year`),
  KEY `ix_alumni_profiles_status` (`career_status`),
  KEY `ix_alumni_profiles_reviewer` (`reviewed_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_rate_limits`
--

CREATE TABLE IF NOT EXISTS `alumni_rate_limits` (
  `k` char(40) NOT NULL,
  `hits` int(10) UNSIGNED NOT NULL,
  `window_start` datetime NOT NULL,
  PRIMARY KEY (`k`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_users`
--

CREATE TABLE IF NOT EXISTS `alumni_users` (
  `alumni_user_id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` int(10) UNSIGNED NOT NULL,
  `user_uid` varchar(64) NOT NULL,
  `student_id` int(10) UNSIGNED NOT NULL,
  `email` varchar(190) NOT NULL,
  `full_name` varchar(190) NOT NULL,
  `program_name` varchar(190) DEFAULT NULL,
  `academic_year` varchar(9) DEFAULT NULL,
  `batch_year` smallint(5) UNSIGNED DEFAULT NULL,
  `approval` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending',
  `graduated_at` datetime DEFAULT NULL,
  `synced_at` datetime NOT NULL,
  `created_at` datetime NOT NULL,
  PRIMARY KEY (`alumni_user_id`),
  UNIQUE KEY `uq_alumni_users_user` (`user_id`),
  UNIQUE KEY `uq_alumni_users_uid` (`user_uid`),
  UNIQUE KEY `uq_alumni_users_student` (`student_id`),
  KEY `idx_alumni_users_approval` (`approval`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- --------------------------------------------------------

--
-- Table structure for table `alumni_work_history`
--

CREATE TABLE IF NOT EXISTS `alumni_work_history` (
  `id` int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` int(10) UNSIGNED NOT NULL,
  `status` enum('Employed','Unemployed','Further Studies') NOT NULL,
  `job_title` varchar(100) NOT NULL DEFAULT '',
  `company` varchar(100) NOT NULL DEFAULT '',
  `industry` varchar(60) NOT NULL DEFAULT '',
  `start_year` smallint(6) NOT NULL,
  `end_year` smallint(6) DEFAULT NULL,
  `created_at` datetime NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_alumni_work_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

--
-- Constraints for dumped tables
--

--
-- Constraints for table `alumni_admin_log`
--
ALTER TABLE `alumni_admin_log`
  ADD CONSTRAINT `fk_alumni_log_admin` FOREIGN KEY (`admin_id`) REFERENCES `alumni_admins` (`admin_id`) ON DELETE SET NULL;

--
-- Constraints for table `alumni_board_comments`
--
ALTER TABLE `alumni_board_comments`
  ADD CONSTRAINT `fk_alumni_cmt_parent` FOREIGN KEY (`parent_id`) REFERENCES `alumni_board_comments` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_cmt_post` FOREIGN KEY (`post_id`) REFERENCES `alumni_board_posts` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_cmt_user` FOREIGN KEY (`user_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_board_comment_edits`
--
ALTER TABLE `alumni_board_comment_edits`
  ADD CONSTRAINT `fk_alumni_cedit_cmt` FOREIGN KEY (`comment_id`) REFERENCES `alumni_board_comments` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_board_likes`
--
ALTER TABLE `alumni_board_likes`
  ADD CONSTRAINT `fk_alumni_like_post` FOREIGN KEY (`post_id`) REFERENCES `alumni_board_posts` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_like_user` FOREIGN KEY (`user_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_board_posts`
--
ALTER TABLE `alumni_board_posts`
  ADD CONSTRAINT `fk_alumni_posts_user` FOREIGN KEY (`user_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_board_post_edits`
--
ALTER TABLE `alumni_board_post_edits`
  ADD CONSTRAINT `fk_alumni_pedit_post` FOREIGN KEY (`post_id`) REFERENCES `alumni_board_posts` (`id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_notifications`
--
ALTER TABLE `alumni_notifications`
  ADD CONSTRAINT `fk_alumni_notif_actor` FOREIGN KEY (`actor_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_notif_cmt` FOREIGN KEY (`comment_id`) REFERENCES `alumni_board_comments` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_notif_post` FOREIGN KEY (`post_id`) REFERENCES `alumni_board_posts` (`id`) ON DELETE CASCADE,
  ADD CONSTRAINT `fk_alumni_notif_user` FOREIGN KEY (`user_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE;

--
-- Constraints for table `alumni_work_history`
--
ALTER TABLE `alumni_work_history`
  ADD CONSTRAINT `fk_alumni_work_user` FOREIGN KEY (`user_id`) REFERENCES `alumni_profiles` (`user_id`) ON DELETE CASCADE;
COMMIT;

/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
