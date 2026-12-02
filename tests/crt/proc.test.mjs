// js/crt/proc.js: the account the C sees (phase2/README.md, config.unix_username).
import test from 'node:test';
import assert from 'node:assert/strict';
import { resetProcess, getlogin, getpwuid, getpwnam, getuid, getenv } from '../../js/crt/proc.js';
import { cstrToJs, lit } from '../../js/crt/mem.js';

const name = (pw) => cstrToJs(pw.pw_name);
const cstr = lit;   // a C string

test('without unix_username: no login, no name, an unnamed entry for the uid', () => {
    resetProcess({ env: { HOME: '/home/rodney' } });
    assert.equal(getlogin(), null);
    assert.equal(getenv(cstr('USER')), null);
    assert.equal(name(getpwuid(getuid())), '');   // check_user_string: matches no list
    assert.equal(getpwnam(cstr('rodney')), null);
    assert.equal(getpwnam(cstr('')), null);
});
test('with unix_username: that account everywhere', () => {
    resetProcess({ env: { HOME: '/home/rodney', USER: 'wiz' }, login: 'wiz' });
    assert.equal(cstrToJs(getlogin()), 'wiz');
    assert.equal(name(getpwuid(getuid())), 'wiz');
    assert.equal(name(getpwnam(cstr('wiz'))), 'wiz');
    assert.equal(getpwnam(cstr('rodney')), null);
});
