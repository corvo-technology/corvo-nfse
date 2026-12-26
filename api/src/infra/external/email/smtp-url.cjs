// @ts-check

/** @param {string} value */
function parseSmtpUrl(value) {
  const url = URL.parse(value);
  if (!url || !['smtp:', 'smtps:'].includes(url.protocol) || !url.hostname) {
    return null;
  }
  if (
    url.port === '0' ||
    (url.pathname && url.pathname !== '/') ||
    url.search ||
    url.hash ||
    Boolean(url.username) !== Boolean(url.password)
  ) {
    return null;
  }

  const secure = url.protocol === 'smtps:';
  try {
    return {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port ? Number(url.port) : secure ? 465 : 587,
      secure,
      ...(url.username && {
        auth: {
          user: decodeURIComponent(url.username),
          pass: decodeURIComponent(url.password),
        },
      }),
    };
  } catch {
    return null;
  }
}

exports.parseSmtpUrl = parseSmtpUrl;
