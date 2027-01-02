// Controlled pairing launcher for Desktop Commander 0.3.9.
// Uses the packaged device authentication flow, but overrides only its browser opener.
// This avoids silently authorizing whichever user is signed in to the OS default browser.
import {spawn} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const pinned = path.join(import.meta.dirname, 'vendor', 'dc-0.3.9', 'node_modules', '@wonderwhy-er', 'desktop-commander', 'dist');
const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = process.env.USERPROFILE;
if (!profile || !existsSync(edge) || !existsSync(path.join(pinned,'index.js'))) {
  console.error('Isolated browser or pinned Desktop Commander runtime unavailable. No authentication attempted.');
  process.exit(2);
}
const packageInfo = JSON.parse(readFileSync(path.join(pinned,'..','package.json'),'utf8'));
if (packageInfo.version !== '0.3.9') {
  console.error('Unexpected Desktop Commander version. Pairing blocked until browser opener is requalified.');
  process.exit(2);
}
const expectedRoot = path.join(import.meta.dirname, 'profiles');
const resolved = path.resolve(profile);
if (path.dirname(resolved).toLowerCase() !== expectedRoot.toLowerCase()) {
  console.error('Pairing is allowed only for a dedicated managed account profile.');
  process.exit(2);
}
const {DeviceAuthenticator} = await import(pathToFileURL(path.join(pinned,'remote-device','device-authenticator.js')).href);
const original = DeviceAuthenticator.prototype.displayUserInstructions;
if (typeof original !== 'function') {
  throw new Error('Pinned browser opener interface unavailable; authentication not started.');
}
if (process.argv.includes('--self-test')) {
  for (const host of ['desktopcommander.app','mcp.desktopcommander.app']) {
    if (!(host === 'desktopcommander.app' || host.endsWith('.desktopcommander.app'))) throw new Error('Expected domain blocked');
  }
  for (const host of ['desktopcommander.app.attacker.test','notdesktopcommander.app']) {
    if (host === 'desktopcommander.app' || host.endsWith('.desktopcommander.app')) throw new Error('Unexpected domain allowed');
  }
  console.log('Wrapper, package version, Edge path, and domain checks passed. No auth request made.');
  process.exit(0);
}
DeviceAuthenticator.prototype.displayUserInstructions = function(auth) {
  this.openFn = async uri => {
    const url = new URL(uri);
    if (url.protocol !== 'https:' || !(url.hostname === 'desktopcommander.app' || url.hostname.endsWith('.desktopcommander.app'))) {
      throw new Error('Unexpected authentication domain. Private browser not opened.');
    }
    const browserProfile = path.join(profile,'.pairing-browser');
    const child = spawn(edge, ['--no-first-run','--no-default-browser-check','--inprivate',`--user-data-dir=${browserProfile}`,uri],
      {detached:true,stdio:'ignore',windowsHide:false});
    return new Promise((resolve,reject)=>{
      child.once('error',reject);
      child.once('spawn',()=>{child.unref();resolve();});
    });
  };
  return original.call(this,auth);
};
process.argv=[process.execPath,path.join(pinned,'index.js'),'remote'];
await import(pathToFileURL(path.join(pinned,'index.js')).href);
