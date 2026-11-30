/**
 * Daemon methods the browser may call through /api/nodes/:id/rpc. Anything not listed is refused,
 * and every mutating call is written to the audit log. Values are timeouts in seconds.
 */
export const READ_METHODS: Record<string, number> = {
  'host.info': 15, 'host.processes': 15, 'network.details': 20,
  'vm.list': 30, 'vm.get': 30, 'vm.xml': 15, 'vm.snapshot.list': 30, 'virt.host': 20, 'virt.osList': 30, 'virt.isos': 30, 'virt.cpuTopology': 15,
  'pool.list': 30, 'vol.list': 60, 'net.list': 30, 'net.leases': 15,
  'svc.list': 30, 'svc.get': 15, 'journal.query': 45, 'journal.boots': 20,
  'storage.overview': 30, 'storage.smart': 45,
  'ctr.list': 30, 'ctr.images': 30, 'ctr.inspect': 20, 'ctr.logs': 30,
  'users.list': 20, 'users.keys': 15, 'users.sessions': 15,
  'updates.check': 400, 'fw.status': 30, 'ufw.status': 30, 'certs.list': 60, 'certs.dnsTxt': 20,
  'caddy.status': 30, 'caddy.config': 20, 'caddy.validate': 90, 'caddy.fmt': 30, 'caddy.backups': 15, 'caddy.logs': 15, 'caddy.logTail': 30, 'logs.resolve': 60, 'fs.list': 15,
}

export const WRITE_METHODS: Record<string, number> = {
  'host.kill': 15, 'host.setHostname': 15, 'power.action': 15,
  'vm.action': 150, 'vm.delete': 120, 'vm.create': 900, 'vm.clone': 1800, 'vm.defineXml': 30, 'vm.update': 60,
  'vm.disk.add': 900, 'vm.disk.remove': 60, 'vm.disk.media': 30, 'vm.nic.add': 30, 'vm.nic.remove': 30, 'vm.nic.update': 30,
  'vm.snapshot.create': 900, 'vm.snapshot.revert': 900, 'vm.snapshot.delete': 300, 'vm.sendKey': 10, 'vm.cpupin': 60,
  'pool.create': 120, 'pool.action': 150, 'vol.create': 900, 'vol.delete': 60, 'vol.resize': 300,
  'net.create': 60, 'net.action': 60,
  'svc.action': 120, 'storage.mount': 60, 'storage.unmount': 60,
  'ctr.action': 150, 'ctr.imageRemove': 150, 'ctr.prune': 900,
  'users.create': 30, 'users.delete': 60, 'users.update': 30, 'users.keys.add': 15, 'users.keys.remove': 15,
  'fw.firewalld': 30, 'fw.ufw': 60,
  'caddy.save': 150, 'certs.upload': 60, 'certs.deploy.save': 90, 'certs.deploy.remove': 15, 'certs.deploy.run': 90, 'caddy.restore': 150, 'caddy.service': 90,
}

/** Streams the browser may open through /ws/stream. */
export const STREAM_KINDS = new Set(['pty', 'exec', 'serial', 'vnc', 'journal.follow', 'ctr.logs.follow', 'ctr.pull', 'updates.apply', 'vol.upload', 'vol.download', 'caddy.log.follow', 'certs.acme'])
/** Streams that give interactive or destructive power and are always audited. */
export const AUDITED_STREAMS = new Set(['pty', 'exec', 'serial', 'vnc', 'ctr.pull', 'updates.apply', 'vol.upload', 'vol.download', 'certs.acme'])
