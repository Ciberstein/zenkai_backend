// Canonical action names written to app.app_logs. Keep them stable — the
// admin panel filters and translates by these exact strings.
const LOG_ACTIONS = {
  ACCOUNT_REGISTER: "account:register",
  ACCOUNT_LOGIN: "account:login",
  ACCOUNT_LOGOUT: "account:logout",
  ACCOUNT_UPDATE: "account:update",
  ACCOUNT_PASSWORD: "account:password",
  ACCOUNT_STATUS: "account:status",
  ACCOUNT_2FA_ENABLE: "account:2fa_enable",
  ACCOUNT_2FA_DISABLE: "account:2fa_disable",
  SESSION_REVOKE: "session:revoke",
  SUBSCRIPTION_GRANT: "subscription:grant",
  SUBSCRIPTION_REVOKE: "subscription:revoke",
  SUBSCRIPTION_SYNC: "subscription:sync",
  PLAN_PRICE: "plan:price",
  ANIME_SYNC: "anime:sync",
  ANIME_UPDATE: "anime:update",
  EPISODE_CREATE: "episode:create",
  EPISODE_UPDATE: "episode:update",
  SOURCE_CREATE: "source:create",
  SUBTITLE_CREATE: "subtitle:create",
  SUBTITLE_UPDATE: "subtitle:update",
  AUDIO_REMOVE: "audio:remove",
  AUDIO_UPDATE: "audio:update",
  SEGMENT_UPDATE: "segment:update",
  UPLOAD_CREATE: "upload:create",
  COMMENT_DELETE: "comment:delete",
  COMMENT_UPDATE: "comment:update",
  CONFIG_UPDATE: "config:update",
  JOB_RUN: "job:run",
};

module.exports = LOG_ACTIONS;
