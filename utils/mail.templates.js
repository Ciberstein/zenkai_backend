// Plantillas de los correos. HTML con tablas y estilos en linea (los clientes de correo no
// entienden CSS moderno) y siempre una version en texto plano.

const ACCENT = "#fcee0a";
const INK = "#07070a";

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const shell = (preheader, content, footer = "Si no has sido tú, ignora este correo: nadie podrá entrar en una cuenta sin el código.") => `<!doctype html>
<html lang="es">
<body style="margin:0;padding:0;background:#f2f2f4;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escape(preheader)}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f2f2f4;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="480" cellspacing="0" cellpadding="0" style="width:100%;max-width:480px;background:#ffffff;border:1px solid #e4e4e8;">
        <tr><td style="background:${INK};padding:20px 28px;">
          <span style="display:inline-block;background:${ACCENT};color:${INK};font:700 16px Arial,sans-serif;padding:6px 10px;">Z</span>
          <span style="color:#ffffff;font:700 18px Arial,sans-serif;letter-spacing:3px;margin-left:10px;vertical-align:middle;">ZENKAI</span>
        </td></tr>
        <tr><td style="padding:32px 28px;font:15px/1.6 Arial,sans-serif;color:#1b1b20;">${content}</td></tr>
        <tr><td style="padding:16px 28px;border-top:1px solid #ececf0;font:12px/1.5 Arial,sans-serif;color:#80808a;">
          ${escape(footer)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

// Codigo para confirmar el correo al crear la cuenta.
const verification = ({ code, username, minutes }) => ({
  subject: `${code} es tu código de Zenkai`,
  text: `Hola ${username},\n\nTu código para verificar tu correo en Zenkai es: ${code}\n\nCaduca en ${minutes} minutos. Si no has creado una cuenta, ignora este correo.\n`,
  html: shell(
    `Tu código de verificación es ${code}`,
    `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
     <p style="margin:0 0 24px;">Usa este código para verificar tu correo y terminar de crear tu cuenta:</p>
     <p style="margin:0 0 24px;text-align:center;">
       <span style="display:inline-block;background:${ACCENT};color:${INK};font:700 34px 'Courier New',monospace;letter-spacing:10px;padding:14px 12px 14px 22px;">${escape(code)}</span>
     </p>
     <p style="margin:0;color:#5c5c66;">Caduca en ${minutes} minutos.</p>`,
  ),
});

// Codigo para restablecer la contrasena.
const recovery = ({ code, username, minutes }) => ({
  subject: `${code} es tu código para recuperar tu contraseña de Zenkai`,
  text: `Hola ${username},\n\nTu código para restablecer la contraseña de Zenkai es: ${code}\n\nCaduca en ${minutes} minutos. Si no lo has pedido tú, ignora este correo: tu contraseña no cambiará.\n`,
  html: shell(
    `Tu código para recuperar la contraseña es ${code}`,
    `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
     <p style="margin:0 0 24px;">Has pedido restablecer tu contraseña. Introduce este código en la página de recuperación:</p>
     <p style="margin:0 0 24px;text-align:center;">
       <span style="display:inline-block;background:${ACCENT};color:${INK};font:700 34px 'Courier New',monospace;letter-spacing:10px;padding:14px 12px 14px 22px;">${escape(code)}</span>
     </p>
     <p style="margin:0;color:#5c5c66;">Caduca en ${minutes} minutos. Si no lo has pedido tú, tu contraseña no cambiará.</p>`,
  ),
});

// Aviso de que un titulo de la lista ya tiene todos sus episodios.
const available = ({ username, title, url }) => ({
  subject: `${title} ya está disponible en Zenkai`,
  text: `Hola ${username},

${title}, que tienes en tu lista, ya tiene todos sus episodios disponibles.

Ver ahora: ${url}
`,
  html: shell(
    `${title} ya tiene todos sus episodios`,
    `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
     <p style="margin:0 0 24px;"><strong>${escape(title)}</strong>, que tienes en tu lista, ya tiene todos sus episodios disponibles.</p>
     <p style="margin:0;text-align:center;">
       <a href="${escape(url)}" style="display:inline-block;background:${ACCENT};color:${INK};font:700 15px Arial,sans-serif;text-decoration:none;padding:12px 24px;">Ver ahora</a>
     </p>`,
    "Recibes este correo porque agregaste este título a tu lista cuando aún no tenía episodios.",
  ),
});

// ─── Suscripcion ──────────────────────────────────────────────────────────────

const FOOT = "Recibes este correo porque tienes una suscripción en Zenkai.";

const button = (url, label) => `<p style="margin:24px 0 0;text-align:center;">
       <a href="${escape(url)}" style="display:inline-block;background:${ACCENT};color:${INK};font:700 15px Arial,sans-serif;text-decoration:none;padding:12px 24px;">${escape(label)}</a>
     </p>`;

const day = (date) => new Date(date).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" });

// Un correo por cada momento de la vida de la suscripcion. `url` lleva a Ajustes > Suscripcion.
const subscription = {
  started: ({ username, plan, url }) => ({
    subject: `Ya tienes ${plan} en Zenkai`,
    text: `Hola ${username},\n\nTu suscripción ${plan} está activa. Gracias por apoyar Zenkai.\n\nGestionarla: ${url}\n`,
    html: shell(`Tu suscripción ${plan} está activa`,
      `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
       <p style="margin:0;">Tu suscripción <strong>${escape(plan)}</strong> está activa. Gracias por apoyar Zenkai.</p>${button(url, "Ver mi suscripción")}`, FOOT),
  }),

  pastDue: ({ username, plan, days, url }) => ({
    subject: `No hemos podido cobrar tu suscripción ${plan}`,
    text: `Hola ${username},\n\nNo hemos podido cobrar tu suscripción ${plan}. Mantendrás tus ventajas ${days} días más mientras reintentamos el cobro.\n\nActualiza tu método de pago: ${url}\n`,
    html: shell(`No hemos podido cobrar tu suscripción ${plan}`,
      `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
       <p style="margin:0;">No hemos podido cobrar tu suscripción <strong>${escape(plan)}</strong>. Mantendrás tus ventajas <strong>${days} días</strong> más mientras reintentamos el cobro. Para evitar que se pierdan, actualiza tu método de pago.</p>${button(url, "Actualizar método de pago")}`, FOOT),
  }),

  canceling: ({ username, plan, until, url }) => ({
    subject: `Tu suscripción ${plan} no se renovará`,
    text: `Hola ${username},\n\nHas cancelado tu suscripción ${plan}. Conservas las ventajas hasta el ${day(until)}; después no se te volverá a cobrar.\n\nSi cambias de idea, puedes reanudarla antes de esa fecha: ${url}\n`,
    html: shell(`Tu suscripción ${plan} no se renovará`,
      `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
       <p style="margin:0;">Has cancelado tu suscripción <strong>${escape(plan)}</strong>. Conservas las ventajas hasta el <strong>${escape(day(until))}</strong>; después no se te volverá a cobrar. Si cambias de idea, puedes reanudarla antes de esa fecha.</p>${button(url, "Reanudar suscripción")}`, FOOT),
  }),

  ended: ({ username, plan, url }) => ({
    subject: `Tu suscripción ${plan} ha terminado`,
    text: `Hola ${username},\n\nTu suscripción ${plan} ha terminado y tu cuenta vuelve al plan gratuito.\n\nPuedes volver a suscribirte cuando quieras: ${url}\n`,
    html: shell(`Tu suscripción ${plan} ha terminado`,
      `<p style="margin:0 0 8px;">Hola <strong>${escape(username)}</strong>,</p>
       <p style="margin:0;">Tu suscripción <strong>${escape(plan)}</strong> ha terminado y tu cuenta vuelve al plan gratuito. Puedes volver a suscribirte cuando quieras.</p>${button(url, "Ver planes")}`, FOOT),
  }),
};

module.exports = { verification, recovery, available, subscription };
