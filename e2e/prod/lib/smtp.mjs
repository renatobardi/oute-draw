// O servidor de e-mail do E2E no CI (#604): aceita o que o app manda e guarda em um arquivo, sem mandar a ninguém.
// SMTP em texto puro, sem STARTTLS nem senha, só em loopback. Uso: node smtp.mjs <porta> <arquivo.jsonl>
import { appendFileSync } from "node:fs";
import net from "node:net";
import { pathToFileURL } from "node:url";

export const start = (port, file) =>
  new Promise((ok) => {
    const server = net.createServer((sock) => {
      let buf = "";
      let data = null;
      let from = "";
      const to = [];
      sock.setEncoding("utf8");
      sock.write("220 e2e ESMTP\r\n");
      sock.on("error", () => {});
      sock.on("data", (chunk) => {
        buf += chunk;
        for (;;) {
          if (data !== null) {
            const end = buf.indexOf("\r\n.\r\n");
            if (end < 0) return;
            appendFileSync(file, `${JSON.stringify({ from, to, data: buf.slice(0, end) })}\n`);
            buf = buf.slice(end + 5);
            data = null;
            sock.write("250 ok\r\n");
            continue;
          }
          const nl = buf.indexOf("\r\n");
          if (nl < 0) return;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          const cmd = line.slice(0, 4).toUpperCase();
          if (cmd === "EHLO" || cmd === "HELO") sock.write("250 e2e\r\n");
          else if (cmd === "MAIL") (from = /<(.*)>/.exec(line)?.[1] ?? ""), (to.length = 0), sock.write("250 ok\r\n");
          else if (cmd === "RCPT") to.push(/<(.*)>/.exec(line)?.[1] ?? ""), sock.write("250 ok\r\n");
          else if (cmd === "DATA") (data = ""), sock.write("354 end with <CRLF>.<CRLF>\r\n");
          else if (cmd === "QUIT") sock.end("221 bye\r\n");
          else sock.write("250 ok\r\n");
        }
      });
    });
    server.listen(port, "127.0.0.1", () => ok(server));
  });

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [port, file] = process.argv.slice(2);
  await start(Number(port), file);
  console.log(`e-mail do E2E em 127.0.0.1:${port}, guardando em ${file}`);
}
