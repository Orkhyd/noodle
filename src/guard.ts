import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";

/*
 * The preview browser opens links typed by other people, from inside the network that hosts this app.
 * Everything it loads (pages, redirects, scripts, images) goes through this local proxy, which only
 * connects to public IPv4 addresses. The address that was checked is the one that is dialled, so a
 * domain cannot pass the check and then resolve to a private address.
 *
 * IPv6 is refused altogether: machines on a home network usually have public IPv6 addresses, so
 * "public" does not mean "outside" there.
 */

const blocked = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}

export function isPublicIPv4(address: string): boolean {
  return net.isIPv4(address) && !blocked.check(address, "ipv4");
}

export type Resolver = (hostname: string) => Promise<string>;

const OWN_ADDRESS_LIFE = 5 * 60_000;
const OWN_ADDRESS_TRUST = 30 * 60_000;
const RETRY_OWN = 30_000;

async function askOne(server: string, ask: (resolver: dns.Resolver) => Promise<string | undefined>): Promise<string> {
  const resolver = new dns.Resolver({ timeout: 2000, tries: 2 });
  resolver.setServers([server]);
  const address = (await ask(resolver)) ?? "";
  if (!isPublicIPv4(address)) throw new Error("No public address");
  return address;
}

const askOwnAddress = () =>
  Promise.any([
    askOne("208.67.222.222", async (resolver) => (await resolver.resolve4("myip.opendns.com"))[0]),
    askOne("216.239.32.10", async (resolver) => (await resolver.resolveTxt("o-o.myaddr.l.google.com"))[0]?.join("")),
  ]);

export function ownAddressCheck(ask: () => Promise<string>, strict: boolean, now = Date.now): (address: string) => Promise<boolean> {
  const own = new Set<string>();
  let askAgain = 0;
  let trustedUntil = 0;
  let asking: Promise<void> | undefined;
  const learn = async () => {
    const address = await ask().catch(() => "");
    askAgain = now() + (address ? OWN_ADDRESS_LIFE : RETRY_OWN);
    if (address) {
      own.add(address);
      trustedUntil = now() + OWN_ADDRESS_TRUST;
    } else console.warn(`The public address of this network could not be asked.${strict && now() >= trustedUntil ? " No site is opened until it is known." : ""}`);
  };
  return async (address) => {
    if (now() >= askAgain) {
      asking ??= learn().finally(() => (asking = undefined));
      await asking;
    }
    return own.has(address) || (strict && now() >= trustedUntil);
  };
}

export const resolveWith = (isOwn: (address: string) => Promise<boolean>): Resolver => async (hostname) => {
  const addresses = net.isIP(hostname.replace(/^\[|\]$/g, ""))
    ? [hostname]
    : (await dns.lookup(hostname, { family: 4, all: true })).map((entry) => entry.address);
  const [first] = addresses;
  if (!first || !addresses.every(isPublicIPv4)) throw new Error(`Refused: ${hostname} is not a public address`);
  if (await isOwn(first)) throw new Error(`Refused: ${hostname} is the network that hosts this site`);
  return first;
};

export const resolvePublic = resolveWith(ownAddressCheck(askOwnAddress, process.env.NODE_ENV === "production"));

export async function startGuardProxy(resolve: Resolver = resolvePublic): Promise<{ url: string; close: () => void }> {
  const server = http.createServer(async (req, res) => {
    const refuse = () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    };
    try {
      const target = new URL(req.url ?? "");
      if (target.protocol !== "http:") return refuse();
      const headers: http.OutgoingHttpHeaders = { ...req.headers, host: target.host };
      delete headers["proxy-connection"];
      const upstream = http.request(
        {
          host: await resolve(target.hostname),
          port: Number(target.port || 80),
          method: req.method,
          path: target.pathname + target.search,
          headers,
          timeout: 20_000,
        },
        (reply) => {
          reply.on("error", refuse);
          try {
            if (!reply.statusCode || reply.statusCode < 200) throw new Error("Not an answer");
            res.writeHead(reply.statusCode, reply.headers);
          } catch {
            upstream.destroy();
            return refuse();
          }
          reply.pipe(res);
        },
      );
      upstream.on("upgrade", (_reply, socket) => {
        socket.destroy();
        refuse();
      });
      upstream.on("timeout", () => upstream.destroy());
      upstream.on("error", refuse);
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    } catch {
      refuse();
    }
  });

  // HTTPS and WebSockets.
  server.on("connect", async (req, client: net.Socket, head: Buffer) => {
    client.on("error", () => client.destroy());
    try {
      const target = new URL(`http://${req.url}`);
      const upstream = net.connect({ host: await resolve(target.hostname), port: Number(target.port || 80) });
      upstream.setTimeout(20_000, () => upstream.destroy());
      upstream.on("connect", () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on("error", () => client.destroy());
      upstream.on("close", () => client.destroy());
      client.on("close", () => upstream.destroy());
    } catch {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
  });

  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as net.AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
