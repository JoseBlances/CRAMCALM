#!/bin/sh
# Starts the CramCalm container: creates the database tables on first run, then runs Apache.
set -eu

export PORT="${PORT:-8080}"

if ! runuser -u www-data -- /usr/local/bin/php /var/www/html/tools/setup_database.php --wait; then
    echo "The database is not ready; the app will report errors until it is. Check the CRAMCALM_DB_* variables, then redeploy." >&2
fi

# Apache must load exactly one MPM (prefork, for mod_php); Railway can bring the others back.
a2dismod -q -f mpm_event mpm_worker autoindex status > /dev/null 2>&1 || true
a2enmod -q mpm_prefork > /dev/null 2>&1 || true
if ! apache2ctl -t 2> /tmp/apache-configtest.log; then
    echo "Apache configuration check failed:" >&2
    cat /tmp/apache-configtest.log >&2
fi

exec apache2-foreground
