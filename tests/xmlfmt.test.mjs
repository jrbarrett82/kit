// node tests/xmlfmt.test.mjs
import assert from 'node:assert/strict';
import { formatXml, minifyXml, parseXml, XmlError } from '../web/tools/lib/xmlfmt.js';

const src = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE note [<!ELEMENT note (to)>]>
<note   id="1"  lang='en'><to>Tove</to><from/><!-- hi --><body>Don't <b>forget</b> me</body>
<data><![CDATA[a < b && c > d]]></data><empty></empty><attr x="a>b"/></note>`;

assert.equal(formatXml(src), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE note [<!ELEMENT note (to)>]>
<note id="1" lang='en'>
  <to>Tove</to>
  <from/>
  <!-- hi -->
  <body>Don't <b>forget</b> me</body>
  <data><![CDATA[a < b && c > d]]></data>
  <empty/>
  <attr x="a>b"/>
</note>
`);
assert.ok(formatXml(src, { indent: '\t', collapseEmpty: false }).includes('\t<empty></empty>'));
assert.equal(minifyXml(src), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE note [<!ELEMENT note (to)>]><note id="1" lang='en'><to>Tove</to><from/><body>Don't <b>forget</b> me</body><data><![CDATA[a < b && c > d]]></data><empty/><attr x="a>b"/></note>`);
assert.ok(minifyXml(src, { keepComments: true }).includes('<!-- hi -->'));
// formatting is idempotent
assert.equal(formatXml(formatXml(src)), formatXml(src));

const err = (s, re, line) => {
  try { parseXml(s); assert.fail('expected an error'); } catch (e) {
    assert.ok(e instanceof XmlError, e.message); assert.match(e.message, re); if (line) assert.equal(e.line, line);
  }
};
err('<a>\n<b>\n</a>', /<\/a> does not match <b> opened on line 2/, 3);
err('<a>\n  <b>x</b>', /<a> is never closed/, 1);
err('<a/><b/>', /Second root/);
err('</a>', /no matching opening tag/);
err('<a x=1/>', /values need quotes/);
err('<a x="1" x="2"/>', /Duplicate attribute/);
err('<a><!-- oops</a>', /Unclosed comment/);
err('hello <a/>', /Text outside/);
err('<a>1 < 2</a>', /escape it as &lt;/);
err('', /No root/);
console.log('xmlfmt: all tests passed');
