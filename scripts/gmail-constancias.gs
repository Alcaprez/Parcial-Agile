/**
 * ALGARROBO — Constancias de transferencia reenviadas por los clientes.
 *
 * El cliente transfiere y reenvía la constancia que le mandó su banco al correo de pagos del negocio.
 * Este script (en https://script.google.com, con esa cuenta de Gmail) revisa cada minuto los correos
 * nuevos, saca el monto, el número de operación y el banco, y los envía a la app. La app NO registra
 * el pago: la deja "por verificar" y el administrador la aprueba después de verla en su banco.
 *
 * Propiedades del script (Configuración del proyecto → Propiedades del script). Nunca escribas los valores aquí:
 *   WEBHOOK_URL     https://<tu-app>.vercel.app/api/webhooks/pagos?origen=constancia
 *   WEBHOOK_SECRET  el mismo valor que WEBHOOK_GMAIL_SECRET en Vercel
 *   CONSULTA        (opcional) búsqueda de Gmail. Por defecto: (operación OR operacion) newer_than:2d
 *
 * Luego ejecuta una vez `instalar` y acepta los permisos.
 * Para probar el lector sin enviar nada: abre un correo de constancia, copia su ID de la URL y
 * ejecuta `probarLectura` después de poner ese ID en PRUEBA_ID.
 */

var PRUEBA_ID = "";

function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "revisarConstancias") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("revisarConstancias").timeBased().everyMinutes(1).create();
  revisarConstancias();
}

function revisarConstancias() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty("WEBHOOK_URL");
  var secreto = props.getProperty("WEBHOOK_SECRET");
  if (!url || !secreto) throw new Error("Faltan WEBHOOK_URL o WEBHOOK_SECRET en las propiedades del script.");
  var consulta = props.getProperty("CONSULTA") || "(operación OR operacion) newer_than:2d";
  var hechos = JSON.parse(props.getProperty("CONSTANCIAS_HECHAS") || "[]");

  GmailApp.search(consulta, 0, 30).forEach(function (hilo) {
    hilo.getMessages().forEach(function (msg) {
      var id = msg.getId();
      if (hechos.indexOf(id) !== -1) return;
      var c = leerConstancia(msg.getPlainBody() || "", msg.getSubject() || "");
      if (!c) {
        console.log(id, "no se pudo leer monto u operación:", (msg.getSubject() || "").slice(0, 80));
        hechos.push(id);
        return;
      }
      c.de = msg.getFrom();
      var r = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        headers: { "x-webhook-secret": secreto },
        payload: JSON.stringify(c),
        muteHttpExceptions: true,
      });
      var codigo = r.getResponseCode();
      console.log(id, c.monto, c.operacion, c.banco, codigo, r.getContentText().slice(0, 200));
      // 401 = clave mal configurada o 5xx = error del servidor: se reintenta en el siguiente minuto.
      if (codigo !== 401 && codigo < 500) hechos.push(id);
    });
  });
  props.setProperty("CONSTANCIAS_HECHAS", JSON.stringify(hechos.slice(-300)));
}

/**
 * Lee una constancia de transferencia (BCP, Interbank, BBVA…). Devuelve
 * { monto: "10.00", operacion: "123456", banco: "BCP", fecha: "..." } o null.
 * Acepta "S/ 10", "S/ 10.50", "S/ 1,234.50" y "S/. 10.00".
 */
function leerConstancia(texto, asunto) {
  var t = (asunto + "\n" + texto).replace(/ /g, " ");
  var m =
    t.match(/(?:Monto(?: transferido| enviado| total)?|Importe(?: transferido)?|Total)\s*:?\s*S\/\.?\s*([\d,]+(?:\.\d{1,2})?)/i) ||
    t.match(/S\/\.?\s*([\d,]+\.\d{2})/);
  var op = t.match(/(?:N[°º.]*\s*(?:de\s*)?operaci[óo]n|C[óo]digo de operaci[óo]n|Operaci[óo]n)\s*:?\s*([A-Za-z0-9-]*\d{4,}[A-Za-z0-9-]*)/i);
  if (!m || !op) return null;
  var monto = Number(m[1].replace(/,/g, ""));
  if (!(monto > 0)) return null;
  // Banco de ORIGEN (el del cliente): se quita la línea "Banco destino", que es el banco del negocio.
  var origen = t.replace(/Banco (?:de )?destino[^\n]*/gi, "");
  var banco = /bcp|viabcp/i.test(origen) ? "BCP" : /interbank/i.test(origen) ? "Interbank" : /bbva/i.test(origen) ? "BBVA" : /scotiabank/i.test(origen) ? "Scotiabank" : "Banco";
  // "14/12/2026 10:30" o "14 de Diciembre de 2026 - 02:54 PM"
  var f = t.match(/Fecha(?: y hora)?(?: de (?:la )?operaci[óo]n)?\s*:?\s*([0-9]{1,2}(?:[\/\-][0-9]{1,2}[\/\-][0-9]{2,4}| de [A-Za-zÁÉÍÓÚáéíóú]+ de [0-9]{4})[^\n]{0,20})/i);
  return { monto: monto.toFixed(2), operacion: op[1], banco: banco, fecha: f ? f[1].trim() : "" };
}

/** Muestra en el registro lo que el lector saca de un correo, sin enviar nada a la app. */
function probarLectura() {
  if (!PRUEBA_ID) throw new Error("Pon en PRUEBA_ID el ID de un correo de constancia.");
  var msg = GmailApp.getMessageById(PRUEBA_ID);
  console.log(JSON.stringify(leerConstancia(msg.getPlainBody() || "", msg.getSubject() || "")));
}
