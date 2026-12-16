// Older Google-only accounts were created with this shared placeholder hash.
const LEGACY_GOOGLE_PLACEHOLDER = '$2a$12$FYzFce3bSJMGKAsygjjAWuHH0k144LmvVA53XDsQOhdaxG7WHxoKW';

const hasLocalPassword = (user) => Boolean(
  user && user.password && !(user.googleId && user.password === LEGACY_GOOGLE_PLACEHOLDER)
);

module.exports = { hasLocalPassword };
