// `docker run …` -> docker-compose service objects (pure, no DOM). The UI dumps the result as
// YAML. Tested by tests/docker-run.test.mjs.

// ------------------------------------------------------------------ shell words
/** Split shell text into commands of words. Handles quotes, backslash escapes, line
 *  continuations, comments, backtick substitutions (dropped) and ; && || | separators. Text from single quotes has `$` doubled,
 *  since there it was literal and Compose would otherwise interpolate it. */
export function shellSplit(text) {
  const cmds = [];
  let words = [], cur = '', has = false, i = 0;
  const s = String(text).replace(/\r\n?/g, '\n');
  const endWord = () => { if (has) words.push(cur); cur = ''; has = false; };
  const endCmd = () => { endWord(); if (words.length) cmds.push(words); words = []; };
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      if (s[i + 1] === '\n') { i += 2; continue; } // line continuation
      if (i + 1 < s.length) { cur += s[i + 1]; has = true; i += 2; continue; }
      i++; continue;
    }
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      if (j < 0) throw new Error('Unclosed single quote');
      cur += s.slice(i + 1, j).replace(/\$/g, '$$$$'); has = true; i = j + 1; continue;
    }
    if (c === '"') {
      i++; has = true;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && '"\\$`\n'.includes(s[i + 1])) { if (s[i + 1] !== '\n') cur += s[i + 1]; i += 2; continue; }
        cur += s[i++];
      }
      if (i >= s.length) throw new Error('Unclosed double quote');
      i++; continue;
    }
    if (c === '`') {
      // Command substitution (linuxserver docs use `#optional`): can't run it, so drop it.
      const j = s.indexOf('`', i + 1);
      if (j < 0) throw new Error('Unclosed backtick');
      i = j + 1; continue;
    }
    if (c === '#' && !has) { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '\n' || c === ';') { endCmd(); i++; continue; }
    if (c === '&' || c === '|') { endCmd(); while (s[i] === '&' || s[i] === '|') i++; continue; }
    if (c === ' ' || c === '\t') { endWord(); i++; continue; }
    cur += c; has = true; i++;
  }
  endCmd();
  return cmds;
}

// ------------------------------------------------------------------ flags
const VALUE = new Set(('add-host annotation attach blkio-weight blkio-weight-device cap-add cap-drop cgroup-parent cgroupns ' +
  'cidfile cpu-count cpu-percent cpu-period cpu-quota cpu-rt-period cpu-rt-runtime cpu-shares cpus cpuset-cpus cpuset-mems ' +
  'detach-keys device device-cgroup-rule device-read-bps device-read-iops device-write-bps device-write-iops dns dns-opt ' +
  'dns-option dns-search domainname entrypoint env env-file expose gpus group-add health-cmd health-interval health-retries ' +
  'health-start-interval health-start-period health-timeout hostname io-maxbandwidth io-maxiops ip ip6 ipc isolation ' +
  'kernel-memory label label-file link link-local-ip log-driver log-opt mac-address memory memory-reservation memory-swap ' +
  'memory-swappiness mount name net net-alias network network-alias oom-score-adj pid pids-limit platform publish pull ' +
  'restart runtime security-opt shm-size stop-signal stop-timeout storage-opt sysctl tmpfs ulimit user userns uts volume ' +
  'volume-driver volumes-from workdir').split(' '));
const BOOL = new Set(('detach interactive tty rm privileged read-only init publish-all no-healthcheck oom-kill-disable ' +
  'disable-content-trust quiet help sig-proxy use-api-socket').split(' '));
const SHORT = { a: 'attach', c: 'cpu-shares', e: 'env', h: 'hostname', l: 'label', m: 'memory', p: 'publish', u: 'user',
  v: 'volume', w: 'workdir', d: 'detach', i: 'interactive', t: 'tty', P: 'publish-all', q: 'quiet' };
const ALIAS = { net: 'network', 'net-alias': 'network-alias', 'dns-opt': 'dns-option' };
const IGNORED = { detach: 'Compose always runs services detached (docker compose up -d)', rm: 'no Compose equivalent; containers are kept until `docker compose down`',
  cidfile: 'no Compose equivalent', 'detach-keys': 'no Compose equivalent', 'sig-proxy': 'no Compose equivalent',
  attach: 'no Compose equivalent', quiet: 'no Compose equivalent', 'disable-content-trust': 'no Compose equivalent',
  help: 'ignored', 'publish-all': 'Compose has no -P; list the ports explicitly', 'volume-driver': 'set the driver on each top-level volume instead',
  'use-api-socket': 'no Compose equivalent' };

/** Parse the words after `run` into [{flag, value}], the image, and the command. */
export function parseRunArgs(args) {
  const flags = [], unknown = [];
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { i++; break; }
    if (a.startsWith('--')) {
      let [name, val] = a.slice(2).split(/=(.*)/s);
      name = ALIAS[name] || name;
      if (BOOL.has(name)) { flags.push({ flag: name, value: val === undefined ? true : !/^(false|0)$/i.test(val) }); continue; }
      if (!VALUE.has(name)) unknown.push(`--${name}`);
      if (val === undefined) {
        if (!VALUE.has(name)) { flags.push({ flag: name, value: true }); continue; }
        if (i + 1 >= args.length) throw new Error(`--${name} needs a value`);
        val = args[++i];
      }
      flags.push({ flag: name, value: val });
      continue;
    }
    if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        const name = SHORT[a[k]];
        if (!name) { unknown.push(`-${a[k]}`); continue; }
        if (BOOL.has(name)) { flags.push({ flag: name, value: true }); continue; }
        let val = a.slice(k + 1).replace(/^=/, '');
        if (!val) { if (i + 1 >= args.length) throw new Error(`-${a[k]} needs a value`); val = args[++i]; }
        flags.push({ flag: name, value: val });
        break;
      }
      continue;
    }
    break;
  }
  if (i >= args.length) throw new Error('No image found after the options');
  return { flags, image: args[i], command: args.slice(i + 1), unknown };
}

// ------------------------------------------------------------------ mapping
const kvSplit = s => { const j = s.indexOf('='); return j < 0 ? [s, null] : [s.slice(0, j), s.slice(j + 1)]; };
const isNamedSource = src => !!src && !/^[/.~$]/.test(src) && !/^[A-Za-z]:[\\/]/.test(src);
const num = v => (/^-?\d+$/.test(v) ? +v : v);

function serviceName(image, name, taken) {
  let base = (name || image.split('@')[0].split(':')[0].split('/').pop() || 'app').toLowerCase().replace(/[^a-z0-9_.-]+/g, '-').replace(/^[^a-z0-9]+/, '') || 'app';
  let n = base, k = 2;
  while (taken.has(n)) n = `${base}-${k++}`;
  taken.add(n);
  return n;
}

function parseMount(spec) {
  const o = {};
  for (const part of spec.split(',')) {
    const [k, v] = kvSplit(part.trim());
    o[k] = v === null ? true : v;
  }
  const m = { type: o.type || 'volume' };
  const src = o.source ?? o.src;
  const tgt = o.target ?? o.destination ?? o.dst;
  if (src) m.source = src;
  if (tgt) m.target = tgt;
  if (o.readonly === true || o.readonly === 'true' || o.readonly === '1' || o.ro === true || o.ro === 'true') m.read_only = true;
  if (o['bind-propagation']) m.bind = { propagation: o['bind-propagation'] };
  if (o['volume-nocopy'] === true || o['volume-nocopy'] === 'true') m.volume = { nocopy: true };
  if (o['tmpfs-size']) m.tmpfs = { size: num(o['tmpfs-size']) };
  if (o['tmpfs-mode']) m.tmpfs = { ...(m.tmpfs || {}), mode: parseInt(o['tmpfs-mode'], 8) };
  return m;
}

function gpusSpec(v) {
  const d = { driver: 'nvidia', capabilities: ['gpu'] };
  const s = v.replace(/^["']|["']$/g, '');
  if (s === 'all') return { ...d, count: 'all' };
  if (/^\d+$/.test(s)) return { ...d, count: +s };
  const o = {};
  for (const part of s.split(/,(?=[a-z_-]+=)/)) { const [k, val] = kvSplit(part); o[k] = val; }
  const out = { ...d };
  if (o.driver) out.driver = o.driver;
  if (o.count) out.count = o.count === 'all' ? 'all' : +o.count;
  if (o.device) out.device_ids = o.device.split(',');
  if (o.capabilities) out.capabilities = o.capabilities.split(',');
  return out;
}

/** One docker run argument list -> {name, service, volumes, networks, notes}. */
export function runToService(args, taken = new Set()) {
  const { flags, image, command, unknown } = parseRunArgs(args);
  const svc = {}, notes = [], topVolumes = {}, topNetworks = {};
  const list = (k, v) => { (svc[k] ||= []).push(v); };
  const map = (k, key, v) => { (svc[k] ||= {})[key] = v; };
  const res = path => { let o = svc; for (const p of path) o = (o[p] ||= {}); return o; };
  let name = null, envPass = false;
  const env = [], nets = [], aliases = [], ips = {};
  const health = {};
  for (const { flag, value: v } of flags) {
    switch (flag) {
      case 'name': name = v; svc.container_name = v; break;
      case 'publish': list('ports', v); break;
      case 'expose': list('expose', String(v)); break;
      case 'volume': {
        list('volumes', v);
        const src = v.includes(':') ? v.split(':')[0] : null;
        if (isNamedSource(src)) topVolumes[src] = {};
        break;
      }
      case 'mount': {
        const m = parseMount(v);
        list('volumes', m);
        if (m.type === 'volume' && isNamedSource(m.source)) topVolumes[m.source] = {};
        break;
      }
      case 'tmpfs': list('tmpfs', v); break;
      case 'env': { const [k, val] = kvSplit(v); if (val === null) envPass = true; env.push([k, val]); break; }
      case 'env-file': list('env_file', v); break;
      case 'restart': svc.restart = v; break;
      case 'network': {
        if (/^(host|none|bridge|default)$/.test(v) || /^(container|service):/.test(v)) {
          if (v !== 'default') svc.network_mode = v;
        } else nets.push(v);
        break;
      }
      case 'network-alias': aliases.push(v); break;
      case 'ip': ips.ipv4_address = v; break;
      case 'ip6': ips.ipv6_address = v; break;
      case 'hostname': svc.hostname = v; break;
      case 'domainname': svc.domainname = v; break;
      case 'user': svc.user = v; break;
      case 'workdir': svc.working_dir = v; break;
      case 'entrypoint': svc.entrypoint = v === '' ? [''] : v; break;
      case 'label': { const [k, val] = kvSplit(v); map('labels', k, val ?? ''); break; }
      case 'label-file': list('label_file', v); break;
      case 'annotation': { const [k, val] = kvSplit(v); map('annotations', k, val ?? ''); break; }
      case 'cap-add': list('cap_add', v); break;
      case 'cap-drop': list('cap_drop', v); break;
      case 'device': list('devices', v); break;
      case 'device-cgroup-rule': list('device_cgroup_rules', v); break;
      case 'gpus': { const r = res(['deploy', 'resources', 'reservations']); (r.devices ||= []).push(gpusSpec(v)); break; }
      case 'privileged': if (v) svc.privileged = true; break;
      case 'read-only': if (v) svc.read_only = true; break;
      case 'init': if (v) svc.init = true; break;
      case 'tty': if (v) svc.tty = true; break;
      case 'interactive': if (v) svc.stdin_open = true; break;
      case 'memory': res(['deploy', 'resources', 'limits']).memory = v; break;
      case 'cpus': res(['deploy', 'resources', 'limits']).cpus = String(v); break;
      case 'memory-reservation': res(['deploy', 'resources', 'reservations']).memory = v; break;
      case 'pids-limit': svc.pids_limit = num(v); break;
      case 'memory-swap': svc.memswap_limit = num(v); break;
      case 'memory-swappiness': svc.mem_swappiness = num(v); break;
      case 'oom-kill-disable': if (v) svc.oom_kill_disable = true; break;
      case 'oom-score-adj': svc.oom_score_adj = num(v); break;
      case 'cpu-shares': svc.cpu_shares = num(v); break;
      case 'cpuset-cpus': svc.cpuset = v; break;
      case 'cpu-period': svc.cpu_period = num(v); break;
      case 'cpu-quota': svc.cpu_quota = num(v); break;
      case 'cpu-rt-period': svc.cpu_rt_period = num(v); break;
      case 'cpu-rt-runtime': svc.cpu_rt_runtime = num(v); break;
      case 'cpu-count': svc.cpu_count = num(v); break;
      case 'cpu-percent': svc.cpu_percent = num(v); break;
      case 'blkio-weight': (svc.blkio_config ||= {}).weight = num(v); break;
      case 'health-cmd': health.test = ['CMD-SHELL', v]; break;
      case 'health-interval': health.interval = v; break;
      case 'health-timeout': health.timeout = v; break;
      case 'health-retries': health.retries = num(v); break;
      case 'health-start-period': health.start_period = v; break;
      case 'health-start-interval': health.start_interval = v; break;
      case 'no-healthcheck': if (v) health.disable = true; break;
      case 'add-host': list('extra_hosts', v); break;
      case 'dns': list('dns', v); break;
      case 'dns-search': list('dns_search', v); break;
      case 'dns-option': list('dns_opt', v); break;
      case 'log-driver': (svc.logging ||= {}).driver = v; break;
      case 'log-opt': { const [k, val] = kvSplit(v); ((svc.logging ||= {}).options ||= {})[k] = val ?? ''; break; }
      case 'ulimit': {
        const [k, val] = kvSplit(v);
        const [soft, hard] = String(val ?? '').split(':');
        map('ulimits', k, hard !== undefined ? { soft: num(soft), hard: num(hard) } : num(soft));
        break;
      }
      case 'shm-size': svc.shm_size = v; break;
      case 'pid': svc.pid = v; break;
      case 'ipc': svc.ipc = v; break;
      case 'uts': svc.uts = v; break;
      case 'userns': svc.userns_mode = v; break;
      case 'cgroupns': svc.cgroup = v; break;
      case 'cgroup-parent': svc.cgroup_parent = v; break;
      case 'isolation': svc.isolation = v; break;
      case 'security-opt': list('security_opt', v); break;
      case 'sysctl': { const [k, val] = kvSplit(v); map('sysctls', k, num(val ?? '')); break; }
      case 'storage-opt': { const [k, val] = kvSplit(v); map('storage_opt', k, val ?? ''); break; }
      case 'group-add': list('group_add', v); break;
      case 'link': list('links', v); break;
      case 'volumes-from': list('volumes_from', v); break;
      case 'mac-address': svc.mac_address = v; break;
      case 'runtime': svc.runtime = v; break;
      case 'platform': svc.platform = v; break;
      case 'pull': svc.pull_policy = v === 'always' ? 'always' : v === 'never' ? 'never' : 'missing'; break;
      case 'stop-signal': svc.stop_signal = v; break;
      case 'stop-timeout': svc.stop_grace_period = `${v}s`; break;
      default:
        if (IGNORED[flag]) notes.push(`--${flag}: ${IGNORED[flag]}`);
        else notes.push(`--${flag}${v === true ? '' : ` ${v}`}: not converted`);
    }
  }
  if (env.length) {
    // A map reads better; a bare KEY (pass through from the shell) needs the list form.
    svc.environment = envPass ? env.map(([k, v]) => (v === null ? k : `${k}=${v}`)) : Object.fromEntries(env);
  }
  if (Object.keys(health).length) svc.healthcheck = health;
  if (nets.length) {
    if (aliases.length || Object.keys(ips).length) {
      svc.networks = Object.fromEntries(nets.map((n, i) => [n, i === 0 ? { ...(aliases.length ? { aliases } : {}), ...ips } : {}]));
    } else svc.networks = nets;
    for (const n of nets) topNetworks[n] = { external: true };
  } else if (aliases.length) notes.push('--network-alias only works on a user-defined network');
  for (const u of unknown) notes.push(`${u}: unknown option, check the result`);
  const service = { image, ...svc };
  if (command.length) service.command = command;
  return { name: serviceName(image, name, taken), service, volumes: topVolumes, networks: topNetworks, notes };
}

/** Whole pasted text -> {compose, notes, skipped}. compose = {services, volumes?, networks?}. */
export function convert(text) {
  const cmds = shellSplit(text);
  const services = {}, volumes = {}, networks = {}, notes = [], skipped = [];
  const taken = new Set();
  for (let words of cmds) {
    while (words[0] === 'sudo' || words[0] === 'command' || /^\w+=/.test(words[0] || '')) {
      words = words.slice(1);
      while (words[0]?.startsWith('-')) words = words.slice(1); // sudo -E etc.
    }
    if (!/(^|\/)(docker|podman)$/.test(words[0] || '')) { if (words.length) skipped.push(words.join(' ')); continue; }
    let k = 1;
    while (words[k]?.startsWith('-')) k += /^--?(H|host|context|config|log-level)$/.test(words[k]) ? 2 : 1; // global options
    let args;
    if (words[k] === 'run') args = words.slice(k + 1);
    else if (words[k] === 'container' && words[k + 1] === 'run') args = words.slice(k + 2);
    else { skipped.push(words.join(' ')); continue; }
    const r = runToService(args, taken);
    services[r.name] = r.service;
    Object.assign(volumes, r.volumes);
    Object.assign(networks, r.networks);
    for (const n of r.notes) notes.push(cmds.length > 1 ? `${r.name}: ${n}` : n);
  }
  if (!Object.keys(services).length) throw new Error('No `docker run` command found');
  const compose = { services };
  if (Object.keys(volumes).length) compose.volumes = volumes;
  if (Object.keys(networks).length) compose.networks = networks;
  return { compose, notes, skipped };
}
