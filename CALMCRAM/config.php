<?php
/**
 * CramCalm Configuration
 * Emotionally Intelligent Academic Survival System
 */

// App Meta
define('APP_NAME', 'CramCalm');
define('APP_VERSION', '1.0.0');
define('APP_TAGLINE', 'Your emotionally intelligent study companion');

// Settings come from environment variables when hosted (Dockerfile / Railway),
// and fall back to the XAMPP defaults below on a local machine.
function cram_env($name, $default) {
    $value = getenv($name);
    return ($value === false || $value === '') ? $default : $value;
}

// Base path for URL generation ('' when the app is served from the site root)
define('BASE_PATH', rtrim(cram_env('CRAMCALM_BASE_PATH', '/CALMCRAM'), '/'));
define('BASE_DIR', __DIR__);

// MySQL (XAMPP defaults — change if your phpMyAdmin user differs)
define('DB_HOST', cram_env('CRAMCALM_DB_HOST', 'localhost'));
define('DB_PORT', (int) cram_env('CRAMCALM_DB_PORT', '3306'));
define('DB_NAME', cram_env('CRAMCALM_DB_NAME', 'cramcalm'));
define('DB_USER', cram_env('CRAMCALM_DB_USER', 'root'));
define('DB_PASS', cram_env('CRAMCALM_DB_PASSWORD', ''));
define('DB_CHARSET', 'utf8mb4');

// API path used by the frontend sync layer
define('API_PATH', BASE_PATH . '/api');

// Load local overrides first (API keys, etc.)
$localConfig = BASE_DIR . '/config.local.php';
if (is_file($localConfig)) {
    require_once $localConfig;
}

// Study Buddy AI defaults (override in config.local.php or environment variables)
if (!defined('AI_PROVIDER')) {
    define('AI_PROVIDER', cram_env('AI_PROVIDER', 'auto'));
}
if (!defined('GROQ_API_KEY')) {
    define('GROQ_API_KEY', cram_env('GROQ_API_KEY', ''));
}
if (!defined('GROQ_MODEL')) {
    define('GROQ_MODEL', cram_env('GROQ_MODEL', 'openai/gpt-oss-120b'));
}
if (!defined('ANTHROPIC_API_KEY')) {
    define('ANTHROPIC_API_KEY', cram_env('ANTHROPIC_API_KEY', ''));
}
if (!defined('ANTHROPIC_MODEL')) {
    define('ANTHROPIC_MODEL', cram_env('ANTHROPIC_MODEL', 'claude-sonnet-5-5'));
}

// Available pages
define('PAGES', [
    'dashboard'    => 'Dashboard',
    'tasks'        => 'Tasks',
    'focus'        => 'Focus',
    'calendar'     => 'Calendar',
    'analytics'    => 'Analytics',
    'assistant'    => 'Study AI',
    'wisdom-tree'  => 'Wisdom Tree',
    'profile'      => 'Profile',
    'settings'     => 'Settings',
    'onboarding'   => 'Welcome',
    'login'        => 'Log in',
]);

// Navigation tabs (bottom bar)
define('NAV_TABS', [
    ['page' => 'dashboard',  'label' => 'Home',     'icon' => 'home'],
    ['page' => 'tasks',      'label' => 'Tasks',    'icon' => 'tasks'],
    ['page' => 'focus',      'label' => 'Focus',    'icon' => 'focus'],
    ['page' => 'assistant',  'label' => 'AI',       'icon' => 'assistant'],
    ['page' => 'profile',    'label' => 'Me',       'icon' => 'profile'],
]);

// Academic states
define('ACADEMIC_STATES', [
    'stable'   => ['label' => 'Stable',   'emoji' => '☀️'],
    'pressure' => ['label' => 'Pressure', 'emoji' => '⚡'],
    'crisis'   => ['label' => 'Crisis',   'emoji' => '🌊'],
    'burnout'  => ['label' => 'Burnout',  'emoji' => '🌙'],
]);

// Helper function
function asset_url($path) {
    $path = ltrim($path, '/');
    // The file's change time in the URL makes browsers fetch an edited CSS/JS file at once
    $modified = @filemtime(BASE_DIR . '/' . $path);
    return BASE_PATH . '/' . $path . ($modified ? '?v=' . $modified : '');
}

function page_url($page) {
    return BASE_PATH . '/?page=' . urlencode($page);
}

function is_current_page($page) {
    $current = $_GET['page'] ?? 'dashboard';
    return $current === $page;
}
