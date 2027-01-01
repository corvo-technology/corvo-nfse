import {
  RESPONSE_BODY_MAX_BYTES,
  sanitizeResponseBody,
} from './response-body-sanitizer';

const CNPJ = '11222333000181';
const CNPJ_FMT = '11.222.333/0001-81';

describe('sanitizeResponseBody', () => {
  it('returns an empty body for absent values', () => {
    for (const body of [undefined, null, '', Symbol('x'), () => 1])
      expect(sanitizeResponseBody(body)).toEqual({
        text: '',
        truncated: false,
      });
  });

  it('survives circular and hostile objects', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(sanitizeResponseBody(circular).text).toContain('[Circular]');
    const hostile = {
      get boom(): string {
        throw new Error('getter');
      },
    };
    expect(() => sanitizeResponseBody(hostile)).not.toThrow();
  });

  it('masks formatted and bare CNPJ, alphanumeric CNPJ and CPF', () => {
    const { text } = sanitizeResponseBody(
      `a ${CNPJ_FMT} b ${CNPJ} c 12.ABC.345/01DE-35 d 12ABC34501DE35 e 123.456.789-09 f 12345678909 g {"cnpj":${Number(CNPJ)}}`,
    );
    expect(text).toContain('11.***.***/0001-81');
    expect(text).toContain('12.***.***/01DE-35');
    for (const leak of [
      CNPJ,
      CNPJ_FMT,
      '12.ABC.345/01DE-35',
      '12ABC34501DE35',
      '123.456.789-09',
      '12345678909',
    ])
      expect(text).not.toContain(leak);
  });

  it('masks long fiscal ids that embed a document', () => {
    const { text } = sanitizeResponseBody(
      `DPS3550308${CNPJ}00001000000000000001 NFS${'3'.repeat(50)} DPS355030812AB3450DE3500001000000000000001`,
    );
    expect(text).not.toContain(CNPJ);
    expect(text).not.toContain('3'.repeat(20));
    expect(text).not.toContain('12AB3450DE35');
  });

  it('masks emails, tokens, passwords, cookies and authorization', () => {
    const { text } = sanitizeResponseBody(
      'mail fake@example.invalid Authorization: Basic ZmFrZTpmYWtl Cookie: sid=abc; other=def\n' +
        '{"access_token":"tok-fake","senha":"senha-fake"} password=pw-fake Bearer bearer-fake eyJhbGciOi.eyJmYWtlIjoxfQ.sigfake',
    );
    for (const leak of [
      'fake@example.invalid',
      'ZmFrZTpmYWtl',
      'sid=abc',
      'tok-fake',
      'senha-fake',
      'pw-fake',
      'bearer-fake',
      'sigfake',
    ])
      expect(text).not.toContain(leak);
  });

  it('removes PEM blocks, also without END, and XML signatures', () => {
    const { text } = sanitizeResponseBody(
      'x -----BEGIN CERTIFICATE-----\nFAKEPEMDATA\n-----END CERTIFICATE----- y ' +
        '<ds:X509Certificate>FAKEXMLCERT</ds:X509Certificate> ' +
        '<Signature><SignatureValue>FAKESIGVALUE</SignatureValue></Signature> ' +
        '&lt;X509Certificate&gt;FAKEESCAPED&lt;/X509Certificate&gt; ' +
        '-----BEGIN PRIVATE KEY-----\nFAKEKEYDATA no end',
    );
    for (const leak of [
      'FAKEPEMDATA',
      'FAKEXMLCERT',
      'FAKESIGVALUE',
      'FAKEESCAPED',
      'FAKEKEYDATA',
    ])
      expect(text).not.toContain(leak);
    expect(text).toContain('x ');
  });

  it('masks before truncating and cuts on a character boundary', () => {
    const body = `${'ação '.repeat(600)}${CNPJ_FMT} -----BEGIN CERTIFICATE-----\nFAKEPEMDATA`;
    const { text, truncated } = sanitizeResponseBody(body);
    expect(truncated).toBe(true);
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(
      RESPONSE_BODY_MAX_BYTES,
    );
    expect(Buffer.byteLength(text)).toBeGreaterThan(2000);
    expect(text).not.toContain('�');
    expect(text).not.toContain('FAKEPEMDATA');
  });

  it('is not truncated when it fits', () => {
    expect(sanitizeResponseBody('<h1>403</h1>')).toEqual({
      text: '<h1>403</h1>',
      truncated: false,
    });
  });

  describe('JSON bodies', () => {
    const expectMasked = (body: string, leaks: string[]) => {
      const { text } = sanitizeResponseBody(body);
      for (const leak of leaks) expect(text).not.toContain(leak);
      return text;
    };

    it('masks compound and related field names', () => {
      expectMasked(
        '{"p12Password":"fakepass1","pfx_base64":"fakepfx1","x509Certificate":"fakecert1","clientSecretValue":"fakesecret1","credentials":"fakecred1","status":"keep-me"}',
        ['fakepass1', 'fakepfx1', 'fakecert1', 'fakesecret1', 'fakecred1'],
      );
      expect(
        sanitizeResponseBody('{"p12Password":"x","status":"keep-me"}').text,
      ).toContain('keep-me');
    });

    it('masks nested and array values and keeps the output valid JSON', () => {
      const { text } = sanitizeResponseBody(
        '{"password":{"value":"fakenested"},"token":["fakearray"],"ok":1}',
      );
      expect(text).not.toContain('fakenested');
      expect(text).not.toContain('fakearray');
      expect(JSON.parse(text)).toEqual({
        password: '[REDACTED]',
        token: '[REDACTED]',
        ok: 1,
      });
    });

    it('masks already decoded strings (unicode escapes, nested JSON text)', () => {
      const text = expectMasked(
        '{"detail":"11.222.333\\u002F0001-81 \\u0031\\u0031222333000181","msg":"{\\"password\\":\\"fakeinner\\"}"}',
        ['fakeinner', '11222333000181', '11.222.333/0001-81'],
      );
      expect(text).toContain('11.***.***/0001-81');
    });

    it('masks a CNPJ/CPF number or digit string by field name', () => {
      expectMasked('{"cnpjEmitente":11222333000181,"cpf":"1234567890"}', [
        '11222333000181',
        '1234567890',
      ]);
    });

    it('keeps ordinary diagnostic text', () => {
      const { text } = sanitizeResponseBody(
        '{"codigo":"E403","mensagem":"Acesso negado ao recurso"}',
      );
      expect(JSON.parse(text)).toEqual({
        codigo: 'E403',
        mensagem: 'Acesso negado ao recurso',
      });
    });

    it('walks objects that were already parsed, with __proto__ and depth', () => {
      const body = JSON.parse('{"__proto__":{"password":"fakeproto"}}');
      expect(sanitizeResponseBody(body).text).not.toContain('fakeproto');
      let deep: Record<string, unknown> = { password: 'fakedeep' };
      for (let i = 0; i < 100; i++) deep = { n: deep };
      expect(() => sanitizeResponseBody(deep)).not.toThrow();
      expect(sanitizeResponseBody(deep).text).not.toContain('fakedeep');
    });
  });

  describe('text bodies', () => {
    const masked = (body: string, leaks: string[]) => {
      const { text } = sanitizeResponseBody(body);
      for (const leak of leaks) expect(text).not.toContain(leak);
      return text;
    };

    it('masks unterminated, single-quoted and unquoted values', () => {
      masked('{"password":"fake unterminated', ['fake', 'unterminated']);
      masked("{'password': 'fakesingle'}", ['fakesingle']);
      masked('password: fake value with spaces\nnext line', [
        'fake value',
        'spaces',
      ]);
      masked('{"password":{"value":"fakecut"', ['fakecut']);
      masked('credentials[password]=fakebracket&x=1', ['fakebracket']);
      const text = masked('password=fakeform&mensagem=erro visivel', [
        'fakeform',
      ]);
      expect(text).toContain('mensagem=erro visivel');
    });

    describe('closing tag lookup', () => {
      const run = (body: string) => sanitizeResponseBody(body).text;

      it.each([
        ['dot', '<app.token>fakedot</app.token>'],
        ['colon', '<ds:Certificado>fakecolon</ds:Certificado>'],
        ['hyphen', '<api-key>fakehyphen</api-key>'],
      ])('closes tags with a %s in the name', (_label, element) => {
        const text = run(`<a>antes</a>${element}<b>depois</b>`);
        expect(text).not.toMatch(/fake(dot|colon|hyphen)/);
        expect(text).toContain('<a>antes</a>');
        expect(text).toContain('[REDACTED]');
        expect(text).toContain('<b>depois</b>');
      });

      it('ignores case differences between opening and closing tags', () => {
        const text = run('<Token>fakecase</tOKEN><b>depois</b>');
        expect(text).not.toContain('fakecase');
        expect(text).toContain('</tOKEN><b>depois</b>');
      });

      it('accepts spaces and line breaks before the closing >', () => {
        const text = run('<token>fakespace</token \n\t ><b>depois</b>');
        expect(text).not.toContain('fakespace');
        // the sanitizer also collapses whitespace runs, so only the shape is fixed
        expect(text).toMatch(/<token>\[REDACTED\]<\/token\s*><b>depois<\/b>/);
      });

      it('skips candidates with another name, including prefixes', () => {
        const text = run(
          '<token>fakeskip</token-extra></tokens></toke></token x></token><b>depois</b>',
        );
        expect(text).not.toContain('fakeskip');
        expect(text).not.toContain('</token-extra>');
        expect(text).not.toContain('</tokens>');
        expect(text).toContain('<token>[REDACTED]</token><b>depois</b>');
      });

      it('masks to the end of the text when there is no closing tag', () => {
        const text = run('<token>fakeopen <b>mais</b> fim');
        expect(text).not.toContain('fakeopen');
        expect(text).not.toContain('mais');
        expect(text).not.toContain('fim');
        expect(text).toContain('<token>[REDACTED]');
      });

      it('keeps offsets right when lowercasing would change the length', () => {
        const text = run('<token>fakeunicode İİİ</token><b>depois İ</b>');
        expect(text).not.toContain('fakeunicode');
        expect(text).toContain('</token><b>depois İ</b>');
      });

      it('masks several elements and keeps the text between and after', () => {
        const text = run(
          '<token>fakeum</token> meio <senha>fakedois</SENHA> fim',
        );
        expect(text).not.toMatch(/fake(um|dois)/);
        expect(text).toContain('</token> meio <senha>');
        expect(text).toContain('</SENHA> fim');
      });
    });

    it('masks XML and HTML elements with sensitive names', () => {
      masked(
        '<senha>fakexml</senha><token>fakexmltoken</token><pfx>fakepfx</pfx>' +
          '<ds:Certificado>fakecertxml</ds:Certificado><Passphrase>fakepass</Passphrase>' +
          '&lt;Senha&gt;fakeescaped&lt;/Senha&gt; <apiKey>fakeunclosed',
        [
          'fakexml',
          'fakexmltoken',
          'fakepfx',
          'fakecertxml',
          'fakepass',
          'fakeescaped',
          'fakeunclosed',
        ],
      );
    });

    it('masks Basic credentials outside a recognised header, but not the word', () => {
      masked('sent Basic ZmFrZXVzZXI6ZmFrZXBhc3M= to the server', [
        'ZmFrZXVzZXI6ZmFrZXBhc3M=',
      ]);
      expect(sanitizeResponseBody('Basic information is required').text).toBe(
        'Basic information is required',
      );
    });

    it('masks base64 without a PEM frame, also broken into lines', () => {
      const base64 = Buffer.alloc(300, 7).toString('base64');
      const lines = base64.match(/.{1,64}/g) ?? [];
      const text = masked(`cert:\n${lines.join('\n')}\nend`, lines);
      expect(text).toContain('end');
      masked(`cert ${lines.join('\\r\\n')} end`, [
        lines.at(0) ?? '',
        lines.at(2) ?? '',
      ]);
      masked(`cert ${lines.join('\r\n')} end`, [
        lines.at(0) ?? '',
        lines.at(2) ?? '',
      ]);
    });

    it('masks encoded CNPJ before it can hide', () => {
      for (const body of [
        '11.222.333%2F0001-81',
        '11.222.333&#47;0001-81',
        '11.222.333&#x2F;0001-81',
        '11.222.333&sol;0001-81',
        '11.222.333&amp;#47;0001-81',
        '\\u0031\\u0031.222.333/0001-81',
        '11%2E222%2E333%2F0001%2D81',
        '{"cnpj":"11.222.333\\/0001-81"}',
      ]) {
        const { text } = sanitizeResponseBody(body);
        expect(text).not.toContain('222.333');
        expect(text).toContain('11.***.***/0001-81');
      }
    });

    it('keeps the useful text of an IIS page', () => {
      const html =
        '<!DOCTYPE html><html><head><title>403 - Forbidden: Access is denied.</title></head>' +
        '<body><h2>403 - Forbidden: Access is denied.</h2><h3>You do not have permission to view this directory or page using the credentials that you supplied.</h3></body></html>';
      expect(sanitizeResponseBody(html).text).toBe(html);
    });
  });

  describe('numeric document values', () => {
    // Fictitious documents only.
    const CNPJ_MASKED = '11.***.***/0001-81';

    it('masks a numeric CNPJ under any field name', () => {
      const { text } = sanitizeResponseBody(
        '{"title":"Denied","empresa":11222333000181}',
      );
      expect(text).not.toContain('11222333000181');
      expect(JSON.parse(text)).toEqual({
        title: 'Denied',
        empresa: CNPJ_MASKED,
      });
    });

    it('masks a numeric CPF under any field name', () => {
      const { text } = sanitizeResponseBody('{"person":12345678909}');
      expect(text).not.toContain('12345678909');
      expect(JSON.parse(text)).toEqual({ person: '***.***.***-**' });
    });

    it('masks numbers inside arrays and nested objects', () => {
      const { text } = sanitizeResponseBody(
        '[11222333000181,{"a":{"b":[12345678909]}}]',
      );
      expect(text).not.toMatch(/11222333000181|12345678909/);
      expect(JSON.parse(text) as unknown).toEqual([
        CNPJ_MASKED,
        { a: { b: ['***.***.***-**'] } },
      ]);
    });

    it('masks bigint values in objects and arrays', () => {
      const { text } = sanitizeResponseBody({
        empresa: BigInt('11222333000181'),
        lista: [BigInt('12345678909')],
      });
      expect(text).not.toMatch(/11222333000181|12345678909/);
      expect(JSON.parse(text)).toEqual({
        empresa: CNPJ_MASKED,
        lista: ['***.***.***-**'],
      });
    });

    it('masks a body that is just a number or bigint', () => {
      expect(sanitizeResponseBody(11222333000181).text).toBe(CNPJ_MASKED);
      expect(sanitizeResponseBody(BigInt('11222333000181')).text).toBe(
        CNPJ_MASKED,
      );
    });

    it('keeps small numbers as numbers', () => {
      const { text } = sanitizeResponseBody(
        '{"status":403,"retry":1.5,"id":1234567890,"ok":true}',
      );
      expect(JSON.parse(text)).toEqual({
        status: 403,
        retry: 1.5,
        id: 1234567890,
        ok: true,
      });
      expect(sanitizeResponseBody(403).text).toBe('403');
    });
  });

  describe('performance', () => {
    const LIMIT = 256 * 1024;
    const budgetMs = 1000;
    const adversarial: Record<string, string> = {
      dotted: 'a.'.repeat(LIMIT / 2),
      'email-like': 'a@'.repeat(LIMIT / 2),
      'word run': 'a'.repeat(LIMIT),
      'digit run': '1'.repeat(LIMIT),
      'signature open': '<Signature '.repeat(LIMIT / 11),
      'x509 open': '<X509Certificate>'.repeat(LIMIT / 17),
      'pem open': '-----BEGIN '.repeat(LIMIT / 11),
      'pem end open': '-----BEGIN x-----END '.repeat(LIMIT / 21),
      'password keys': 'password='.repeat(LIMIT / 9),
      'password quote': '{"password":"'.repeat(LIMIT / 13),
      'password nested': '{"password":{'.repeat(LIMIT / 13),
      'token elements': '<token>'.repeat(LIMIT / 7),
      'element closes': '<token></token>'.repeat(LIMIT / 15),
      'cpf keys': 'cpf'.repeat(LIMIT / 3),
      'cpf json': '"cpf":1'.repeat(LIMIT / 7),
      jwt: 'eyJ-'.repeat(LIMIT / 4),
      'jwt dots': 'eyJaaaaaa.'.repeat(LIMIT / 10),
      bearer: `Bearer${' '.repeat(LIMIT - 6)}`,
      bearers: 'Bearer '.repeat(LIMIT / 7),
      basic: 'Basic '.repeat(LIMIT / 6),
      entities: '&#47;'.repeat(LIMIT / 5),
      'amp entities': '&amp;'.repeat(LIMIT / 5),
      percent: '%2F'.repeat(LIMIT / 3),
      unicode: '\\u0031'.repeat(LIMIT / 6),
      'base64 lines': `${'A'.repeat(63)}\n`.repeat(LIMIT / 64),
      'base64 plus': 'A+'.repeat(LIMIT / 2),
      separators: ' = '.repeat(LIMIT / 3),
      colons: 'k:'.repeat(LIMIT / 2),
      quotes: '"'.repeat(LIMIT),
      'escaped quotes': '{"password":"' + '\\"'.repeat(LIMIT / 2),
      'cnpj like': '11.222.333/'.repeat(LIMIT / 11),
      'alnum cnpj': 'AAAAAAAAAAAAAAAAAAAA.'.repeat(LIMIT / 21),
      'json array': `[${'{"a":"b"},'.repeat(LIMIT / 11)}1]`,
      'json deep': '['.repeat(LIMIT / 2) + ']'.repeat(LIMIT / 2),
      'json strings': `{${'"a":"11.222.333/0001-81",'.repeat(LIMIT / 27)}"z":1}`,
      whitespace: ' \n'.repeat(LIMIT / 2),
    };

    it.each(Object.keys(adversarial))('stays fast on %s', (name) => {
      const started = Date.now();
      const result = sanitizeResponseBody(adversarial[name]);
      const elapsed = Date.now() - started;
      expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(
        RESPONSE_BODY_MAX_BYTES,
      );
      expect(elapsed).toBeLessThan(budgetMs);
    });

    it('stays fast on inputs larger than the limit', () => {
      const started = Date.now();
      const result = sanitizeResponseBody('a.'.repeat(2_000_000));
      expect(Date.now() - started).toBeLessThan(budgetMs);
      expect(result.truncated).toBe(true);
    });

    it('stays fast on a typical large HTML page', () => {
      const started = Date.now();
      sanitizeResponseBody(
        `<html><body>${'<p>Acesso negado ao recurso solicitado.</p>'.repeat(5000)}</body></html>`,
      );
      expect(Date.now() - started).toBeLessThan(budgetMs);
    });
  });
});
