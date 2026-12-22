import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { after, test } from "node:test";
import { isPublicIPv4, ownAddressCheck, resolvePublic, resolveWith, startGuardProxy } from "../src/guard.ts";

test("private, local and reserved addresses are not public", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.17.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.100.1.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "tower"]) {
    assert.equal(isPublicIPv4(address), false, address);
  }
  for (const address of ["1.1.1.1", "172.32.0.1", "100.128.0.1", "192.169.0.1"]) assert.equal(isPublicIPv4(address), true, address);
});

test("names and literals pointing inside are refused", async () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "[2a01:e0a::1]"]) {
    await assert.rejects(resolvePublic(host), /Refused/, host);
  }
});

test("the public address of the house is refused: its router and its open ports answer from inside", async () => {
  const resolve = resolveWith(async (address) => address === "93.184.216.34");
  await assert.rejects(resolve("93.184.216.34"), /Refused/);
  assert.equal(await resolve("93.184.216.35"), "93.184.216.35");
});

test("online, no site is opened while the public address of the house is unknown", async () => {
  const clock = { now: 1 };
  let known = "";
  const ask = async () => known || Promise.reject(new Error("no answer"));
  const strict = ownAddressCheck(ask, true, () => clock.now);
  assert.equal(await strict("1.1.1.1"), true);
  assert.equal(await ownAddressCheck(ask, false, () => clock.now)("1.1.1.1"), false);
  known = "93.184.216.34";
  clock.now += 31_000;
  assert.deepEqual([await strict("1.1.1.1"), await strict("93.184.216.34")], [false, true]);
  known = "93.184.216.35";
  clock.now += 6 * 60_000;
  assert.deepEqual([await strict("1.1.1.1"), await strict("93.184.216.35")], [false, true], "it is asked again: a house changes address");
  known = "";
  clock.now += 6 * 60_000;
  assert.deepEqual([await strict("1.1.1.1"), await strict("93.184.216.35")], [false, true], "what was known stays known for a while");
  clock.now += 31 * 60_000;
  assert.equal(await strict("1.1.1.1"), true, "but not for ever: the house may have changed address");
});

test("a site that answers nonsense does not stop the server", async () => {
  const answers = ["HTTP/1.1 000 x\r\n\r\n", "HTTP/1.1 099 x\r\nContent-Length: 0\r\n\r\n", "HTTP/1.1 101 x\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n", "HTTP/1.1 101 x\r\n\r\n", "nonsense\r\n\r\n", ""];
  const odd = net.createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", () => socket.end(answers.shift() ?? ""));
  });
  await new Promise<void>((done) => odd.listen(0, "127.0.0.1", done));
  after(() => odd.close());
  const proxy = await startGuardProxy(async () => "127.0.0.1");
  after(proxy.close);
  const { port } = odd.address() as net.AddressInfo;
  while (answers.length) assert.equal(await throughProxy(proxy.url, `http://exemple.fr:${port}/`), 502);
});

// A stand-in for a service on the home network.
let hits = 0;
const internal = http.createServer((_req, res) => {
  hits++;
  res.end("internal");
});
await new Promise<void>((done) => internal.listen(0, "127.0.0.1", done));
const internalPort = (internal.address() as net.AddressInfo).port;
after(() => internal.close());

const throughProxy = (proxy: string, target: string) =>
  new Promise<number>((done, fail) => {
    const { port } = new URL(proxy);
    http.get({ host: "127.0.0.1", port, path: target }, (res) => done(res.resume().statusCode ?? 0)).on("error", fail);
  });

const connect = (proxy: string, target: string) =>
  new Promise<string>((done, fail) => {
    const socket = net.connect(Number(new URL(proxy).port), "127.0.0.1", () => socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    socket.once("data", (data) => {
      done(String(data).split("\r\n")[0] ?? "");
      socket.destroy();
    });
    socket.on("error", fail);
  });

test("the proxy does not reach the inside, over HTTP or CONNECT", async () => {
  const proxy = await startGuardProxy();
  after(proxy.close);
  assert.equal(await throughProxy(proxy.url, `http://127.0.0.1:${internalPort}/`), 502);
  assert.equal(await throughProxy(proxy.url, `http://localhost:${internalPort}/`), 502);
  assert.match(await connect(proxy.url, `127.0.0.1:${internalPort}`), /403/);
  assert.match(await connect(proxy.url, `localhost:${internalPort}`), /403/);
  assert.equal(hits, 0);
});

test("the proxy forwards what the resolver allows", async () => {
  const proxy = await startGuardProxy(async () => "127.0.0.1");
  after(proxy.close);
  assert.equal(await throughProxy(proxy.url, `http://exemple.fr:${internalPort}/`), 200);
  assert.match(await connect(proxy.url, `exemple.fr:${internalPort}`), /200/);
  assert.equal(hits, 1);
});
