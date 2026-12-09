# CramCalm web server (PHP 8.2 + Apache) for Railway or any Docker host.
# Settings come from environment variables (config.php); see DEPLOYMENT.md.

# PHP libraries (the Anthropic SDK) from composer.json
FROM composer:2 AS vendor
WORKDIR /app
COPY composer.json composer.lock* ./
RUN composer install --no-dev --no-interaction --no-progress --prefer-dist --ignore-platform-req=ext-*

FROM php:8.2-apache-bookworm

# Debian's Apache maps /icons/ to its own icon set; the app's icons/ folder needs that path.
RUN docker-php-ext-install pdo_mysql opcache \
    && a2enmod headers \
    && a2dismod -f autoindex status \
    && sed -i '/^\s*Alias \/icons\//d' /etc/apache2/mods-available/alias.conf

COPY docker/php.ini /usr/local/etc/php/conf.d/zz-cramcalm.ini
COPY docker/apache.conf /etc/apache2/sites-available/000-default.conf
COPY docker/entrypoint.sh /usr/local/bin/cramcalm-entrypoint
COPY . /var/www/html/
COPY --from=vendor /app/vendor /var/www/html/vendor

# Apache listens on Railway's $PORT; the code stays read-only for the web server.
RUN printf 'Listen ${PORT}\n' > /etc/apache2/ports.conf \
    && sed -i 's/\r$//' /usr/local/bin/cramcalm-entrypoint \
    && chmod 755 /usr/local/bin/cramcalm-entrypoint \
    && rm -rf /var/www/html/docker /var/www/html/Dockerfile /var/www/html/android \
    && chown -R root:root /var/www/html \
    && find /var/www/html -type d -exec chmod 755 {} + \
    && find /var/www/html -type f -exec chmod 644 {} +

# Served from the site root on the host ("/" = no prefix; locally it lives under /CALMCRAM)
ENV CRAMCALM_BASE_PATH=/ \
    PORT=8080

EXPOSE 8080
CMD ["cramcalm-entrypoint"]
