/**
 * ALGARROBO — Confirmación automática de transferencias leyendo los avisos de abono del BCP en Gmail.
 *
 * Se instala en https://script.google.com con la cuenta de Gmail que recibe los avisos del banco.
 * Cada minuto busca correos nuevos de abono, saca el monto y el número de operación y los envía a
 * /api/webhooks/pagos?origen=gmail. La app registra el pago solo si hay un cobro por transferencia
 * pendiente por ese monto exacto.
 *
 * Configuración (Configuración del proyecto → Propiedades del script). Nunca escribas los valores aquí:
 *   WEBHOOK_URL     https://<tu-app>.vercel.app/api/webhooks/pagos?origen=gmail
 *   WEBHOOK_SECRET  el mismo valor que WEBHOOK_GMAIL_SECRET en Vercel
 *   CONSULTA        (opcional) búsqueda de Gmail. Por defecto: "Total abonado" newer_than:1d
 *
 * Después ejecuta una vez `instalar` (pide permisos de Gmail y de conexión externa).
 */

/** Minutos que se reintenta un aviso sin cobro pendiente (el cliente pudo pagar antes de que se genere). */
var MINUTOS_REINTENTO = 30;

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "revisarAbonos") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("revisarAbonos").timeBased().everyMinutes(1).create();
  revisarAbonos();
}

function revisarAbonos() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("WEBHOOK_URL");
  var secreto = props.getProperty("WEBHOOK_SECRET");
  if (!url || !secreto) throw new Error("Faltan WEBHOOK_URL o WEBHOOK_SECRET en las propiedades del script.");
  var consulta = props.getProperty("CONSULTA") || '"Total abonado" newer_than:1d';

  // IDs de mensajes ya resueltos (Gmail agrupa avisos parecidos en un mismo hilo, por eso no se usan etiquetas).
  var hechos = JSON.parse(props.getProperty("PROCESADOS") || "[]");
  var ahora = Date.now();

  GmailApp.search(consulta, 0, 30).forEach(function (hilo) {
    hilo.getMessages().forEach(function (msg) {
      var id = msg.getId();
      if (hechos.indexOf(id) !== -1) return;

      var abono = extraerAbono(msg.getPlainBody() || "");
      if (!abono) {
        hechos.push(id); // no es un aviso de abono que se pueda leer
        return;
      }
      var fecha = Utilities.formatDate(msg.getDate(), "America/Lima", "yyyyMMdd");
      var respuesta = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        headers: { "x-webhook-secret": secreto },
        payload: JSON.stringify({ monto: abono.monto, referencia: "BCP-" + fecha + "-" + abono.operacion, banco: "BCP" }),
        muteHttpExceptions: true,
      });
      var codigo = respuesta.getResponseCode();
      var cuerpo = {};
      try {
        cuerpo = JSON.parse(respuesta.getContentText());
      } catch (e) {}
      console.log(id, abono.monto, abono.operacion, codigo, respuesta.getContentText().slice(0, 200));

      var viejo = ahora - msg.getDate().getTime() > MINUTOS_REINTENTO * 60 * 1000;
      // Listo si se registró, si la app dijo que el aviso no sirve (400) o si ya pasó el tiempo de
      // reintento. Un 401 (clave mal configurada) no se descarta: se reintenta al corregirla.
      if (cuerpo.conciliado === true || codigo === 400 || viejo) hechos.push(id);
    });
  });

  props.setProperty("PROCESADOS", JSON.stringify(hechos.slice(-300)));
}

/**
 * Lee un aviso de abono del BCP. Devuelve { monto: "10.00", operacion: "5744" } o null.
 * Acepta "S/ 10", "S/ 10.50" y "S/ 1,234.50".
 */
function extraerAbono(texto) {
  var m =
    texto.match(/Total abonado\s*S\/\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    texto.match(/Monto(?: abonado| recibido)?\s*S\/\s*([\d,]+(?:\.\d{1,2})?)/i);
  var op = texto.match(/N[úu]mero de operaci[óo]n\s*:?\s*([A-Za-z0-9-]+)/i);
  if (!m || !op) return null;
  var monto = Number(m[1].replace(/,/g, ""));
  if (!(monto > 0)) return null;
  return { monto: monto.toFixed(2), operacion: op[1] };
}
