// node tests/docker-run.test.mjs
import assert from 'node:assert/strict';
import { shellSplit, parseRunArgs, convert } from '../web/tools/lib/docker-run.js';

// shell words
assert.deepEqual(shellSplit(`docker run -e "A=b c" -e 'X=$HOME' \\\n  img`), [['docker', 'run', '-e', 'A=b c', '-e', 'X=$$HOME', 'img']]);
assert.deepEqual(shellSplit('a b; c && d | e # comment\nf'), [['a', 'b'], ['c'], ['d'], ['e'], ['f']]);
assert.deepEqual(shellSplit('echo "a \\"q\\" $X"'), [['echo', 'a "q" $X']]);
assert.throws(() => shellSplit('docker run "oops'), /Unclosed/);

// flag clusters and attached values
const p = parseRunArgs(['-dit', '-p8080:80', '--name=web', '-v', '/a:/b', 'nginx:1.27', 'nginx', '-g', 'daemon off;']);
assert.deepEqual(p.flags.map(f => f.flag), ['detach', 'interactive', 'tty', 'publish', 'name', 'volume']);
assert.equal(p.flags[3].value, '8080:80');
assert.equal(p.image, 'nginx:1.27');
assert.deepEqual(p.command, ['nginx', '-g', 'daemon off;']);

// linuxserver plex
const plex = convert(`docker run -d \\
  --name=plex \\
  --net=host \\
  -e PUID=1000 \\
  -e PGID=1000 \\
  -e TZ=Etc/UTC \\
  -e VERSION=docker \\
  -e PLEX_CLAIM= \`#optional\` \\
  -v /path/to/plex/library:/config \\
  -v /path/to/tvseries:/tv \\
  -v /path/to/movies:/movies \\
  --restart unless-stopped \\
  lscr.io/linuxserver/plex:latest`);
const ps = plex.compose.services.plex;
assert.equal(ps.image, 'lscr.io/linuxserver/plex:latest');
assert.equal(ps.container_name, 'plex');
assert.equal(ps.network_mode, 'host');
assert.equal(ps.restart, 'unless-stopped');
assert.deepEqual(ps.environment, { PUID: '1000', PGID: '1000', TZ: 'Etc/UTC', VERSION: 'docker', PLEX_CLAIM: '' });
assert.equal(ps.volumes.length, 3);
assert.equal(plex.compose.volumes, undefined);
assert.ok(plex.notes.some(n => n.startsWith('--detach')));

// ollama with GPU, named volume
const ol = convert('docker run -d --gpus=all -v ollama:/root/.ollama -p 11434:11434 --name ollama ollama/ollama');
const os = ol.compose.services.ollama;
assert.deepEqual(os.deploy.resources.reservations.devices, [{ driver: 'nvidia', capabilities: ['gpu'], count: 'all' }]);
assert.deepEqual(ol.compose.volumes, { ollama: {} });
assert.deepEqual(os.ports, ['11434:11434']);

// nvidia specific devices, limits, healthcheck, logging, ulimits, sysctls, network
const g = convert(`sudo docker container run --rm -it --gpus '"device=0,1"' --memory 4g --cpus 2.5 \
  --health-cmd "curl -f http://localhost/ || exit 1" --health-interval 30s --health-retries 3 \
  --log-driver json-file --log-opt max-size=10m --ulimit nofile=65535:65535 --ulimit nproc=512 \
  --sysctl net.core.somaxconn=1024 --network proxy --network-alias api --cap-add NET_ADMIN \
  --mount type=volume,src=data,dst=/data,readonly --tmpfs /run --shm-size 1g --init \
  -e PASS -e MODE=prod --add-host host.docker.internal:host-gateway nvidia/cuda:12.4.0-base-ubuntu22.04 nvidia-smi`);
const gs = g.compose.services.cuda;
assert.deepEqual(gs.deploy.resources.reservations.devices, [{ driver: 'nvidia', capabilities: ['gpu'], device_ids: ['0', '1'] }]);
assert.deepEqual(gs.deploy.resources.limits, { memory: '4g', cpus: '2.5' });
assert.deepEqual(gs.healthcheck, { test: ['CMD-SHELL', 'curl -f http://localhost/ || exit 1'], interval: '30s', retries: 3 });
assert.deepEqual(gs.logging, { driver: 'json-file', options: { 'max-size': '10m' } });
assert.deepEqual(gs.ulimits, { nofile: { soft: 65535, hard: 65535 }, nproc: 512 });
assert.deepEqual(gs.sysctls, { 'net.core.somaxconn': 1024 });
assert.deepEqual(gs.networks, { proxy: { aliases: ['api'] } });
assert.deepEqual(g.compose.networks, { proxy: { external: true } });
assert.deepEqual(gs.volumes, [{ type: 'volume', source: 'data', target: '/data', read_only: true }]);
assert.deepEqual(g.compose.volumes, { data: {} });
assert.deepEqual(gs.environment, ['PASS', 'MODE=prod']);
assert.equal(gs.tty, true); assert.equal(gs.stdin_open, true); assert.equal(gs.init, true);
assert.deepEqual(gs.command, ['nvidia-smi']);
assert.ok(g.notes.some(n => n.startsWith('--rm')));

// multiple commands, duplicate names, non-docker lines skipped
const m = convert('docker network create x\ndocker run redis\ndocker run redis:7 && echo hi');
assert.deepEqual(Object.keys(m.compose.services), ['redis', 'redis-2']);
assert.equal(m.skipped.length, 2);
assert.throws(() => convert('ls -la'), /No `docker run`/);
assert.throws(() => convert('docker run -d'), /No image/);
console.log('docker-run: all tests passed');
