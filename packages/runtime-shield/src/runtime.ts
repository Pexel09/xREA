import type { CompiledIntegrityEntry, CompiledRuntimeAction, CompiledRuntimePolicy } from './policy.js';

export interface RuntimeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RuntimeDigest {
  digest(algorithm: string, data: ArrayBuffer): Promise<ArrayBuffer>;
}

export interface RuntimeCrypto {
  readonly subtle?: RuntimeDigest;
}

export interface RuntimeFetchInit {
  cache?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  keepalive?: boolean;
}

export interface RuntimeResponse {
  readonly ok: boolean;
  arrayBuffer?(): Promise<ArrayBuffer>;
  json?(): Promise<unknown>;
}

export interface RuntimeElement {
  textContent?: string | null;
  style?: { cssText?: string };
  appendChild(child: RuntimeElement): void;
}

export interface RuntimeMetaElement {
  getAttribute?(name: string): string | null;
}

export interface RuntimeDocument {
  createElement(tag: string): RuntimeElement;
  readonly body?: RuntimeElement | null;
  readonly documentElement?: RuntimeElement | null;
  querySelector?(selector: string): RuntimeMetaElement | null;
  readonly cookie?: string;
}

export interface RuntimeLocation {
  href?: string;
  reload?(): void;
  assign?(url: string): void;
}

export interface RuntimePerformance {
  now(): number;
}

export interface RuntimeWindow {
  readonly document?: RuntimeDocument;
  setTimeout?(handler: () => void, timeout?: number): unknown;
  clearTimeout?(id: unknown): void;
  sessionStorage?: RuntimeStorage | null;
  fetch?(input: string, init?: RuntimeFetchInit): Promise<RuntimeResponse>;
  crypto?: RuntimeCrypto;
  performance?: RuntimePerformance;
  Date?: { now(): number };
  location?: RuntimeLocation;
  navigator?: { webdriver?: boolean };
  outerWidth?: number;
  innerWidth?: number;
  outerHeight?: number;
  innerHeight?: number;
}

/*
 * The shipped body is produced with Function.prototype.toString(), so every
 * identifier inside `r` is deliberately short and non-semantic. Helper names:
 * d=now, e=score, f=lastScoreAt, g=seen, h=timer, i=counts, j=lastActionAt,
 * k=storageKey, l=storage, n=record, o=save, p=evaluate, q=schedule,
 * s=integrityCheck, q2=probes, d2=wall-clock now (persisted cooldowns),
 * B=signalScores, C=licenseToken, V=readToken, L=verifyLicense,
 * Y=flushReport, R=scheduleReport, Q=inFlightReport, X=reportRequestId.
 * Comments must stay outside the function.
 */
function r(a: CompiledRuntimePolicy, b: RuntimeWindow, c: RuntimeDocument): void {
  try {
    if (!a || a.v !== 1 || !Array.isArray(a.a) || !Array.isArray(a.d)) return;
    if (!b || !c || typeof c.createElement !== 'function') return;

    function d(): number {
      try {
        if (b.performance && typeof b.performance.now === 'function') return b.performance.now();
      } catch (t) {}
      return Date.now();
    }

    function d2(): number {
      try {
        var t = b.Date;
        if (t && typeof t.now === 'function') return t.now();
      } catch (u) {}
      return Date.now();
    }

    var e = 0;
    var f = 0;
    var g: Record<string, number> = {};
    var h: unknown = null;
    var i: Record<string, number> = {};
    var j = 0;
    var k = 'x' + a.b;
    var l: RuntimeStorage | null = null;
    var B: Record<string, number> = {};
    var C: string | null = null;
    var Q = 0;
    var X = 0;

    try {
      l = b.sessionStorage || null;
    } catch (t) {
      l = null;
    }

    try {
      if (l) {
        var m = l.getItem(k);
        if (m) {
          var n2 = JSON.parse(m) as { c?: Record<string, number>; t?: number };
          if (n2 && typeof n2 === 'object') {
            if (n2.c && typeof n2.c === 'object') i = n2.c;
            if (typeof n2.t === 'number' && n2.t >= 0 && n2.t < 1e15) j = n2.t;
          }
        }
      }
    } catch (t) {}

    function o(): void {
      try {
        if (l) l.setItem(k, JSON.stringify({ c: i, t: j }));
      } catch (t) {}
    }

    function n(t: string, u: number, v: number, w: number): void {
      if (w) return;
      if (g[t]) return;
      g[t] = 1;
      var r0 = u * v;
      if (r0 > 100) r0 = 100;
      if (r0 > 0) {
        var s0 = (B[t] || 0) + r0;
        B[t] = s0 > 100 ? 100 : s0;
      }
      var x = d();
      if (f > 0 && x > f) {
        var y = 1 - (x - f) / 600000;
        if (y < 0) y = 0;
        e = e * y;
      }
      e = e + u * v;
      if (e > 100) e = 100;
      if (e < 0) e = 0;
      f = x;
      q();
    }

    function q(): void {
      if (h !== null) return;
      if (typeof b.setTimeout !== 'function') return;
      var t = a.d[0];
      var u = a.d[1];
      if (typeof t !== 'number' || typeof u !== 'number' || u < t || t < 0) return;
      var v = u - t;
      var w = t + (v > 0 ? Math.floor(Math.random() * (v + 1)) : 0);
      try {
        h = b.setTimeout(function () {
          try {
            p();
          } catch (x) {
            h = null;
          }
        }, w);
      } catch (x) {
        h = null;
      }
    }

    function p(): void {
      h = null;
      var t = Math.round(e);
      if (t <= 0) return;
      var u: CompiledRuntimeAction | null = null;
      var G = 0;
      for (var v = 0; v < a.a.length; v++) {
        var w = a.a[v];
        if (!w || typeof w.k !== 'number' || typeof w.s !== 'number') continue;
        if (t < w.s) continue;
        if (!u || w.s > u.s) {
          u = w;
          G = v;
        }
      }
      if (!u || u.k === 0) return;
      var x = typeof u.p === 'number' ? u.p : 1;
      if (Math.random() >= x) return;
      var y = d2();
      if (typeof a.c === 'number' && a.c > 0 && j > 0 && y - j < a.c) return;
      var z = typeof u.c === 'number' ? u.c : 1;
      var A = i['' + G] || 0;
      if (A >= z) return;

      if (u.k === 1) {
        if (!b.location || typeof b.location.reload !== 'function') return;
        i['' + G] = A + 1;
        j = y;
        o();
        try {
          b.location.reload();
        } catch (B) {}
        return;
      }

      if (u.k === 2) {
        var C = c.createElement('div');
        if (!C) return;
        if (typeof u.t === 'string' && u.t) {
          var D = c.createElement('div');
          if (!D) return;
          D.textContent = u.t;
          if (D.style) D.style.cssText = 'font-weight:600;margin-bottom:4px;';
          C.appendChild(D);
        }
        var E = c.createElement('div');
        if (!E) return;
        E.textContent = typeof u.m === 'string' ? u.m : '';
        C.appendChild(E);
        if (C.style) {
          C.style.cssText =
            'position:fixed;right:16px;bottom:16px;max-width:320px;padding:12px 14px;background:#111;color:#fff;font:13px/1.4 system-ui,sans-serif;border-radius:8px;box-shadow:0 4px 24px rgba(0,0,0,.35);z-index:2147483647;';
        }
        var F = c.body || c.documentElement;
        if (!F) return;
        F.appendChild(C);
        i['' + G] = A + 1;
        j = y;
        o();
        return;
      }

      if (u.k === 3) {
        if (typeof u.u !== 'string' || !b.location) return;
        i['' + G] = A + 1;
        j = y;
        o();
        try {
          if (typeof b.location.assign === 'function') b.location.assign(u.u);
          else b.location.href = u.u;
        } catch (B) {}
      }
    }

    function s(t: CompiledIntegrityEntry, u: number): void {
      if (!t || typeof t.u !== 'string' || typeof t.h !== 'string') return;
      var v = b.fetch;
      if (typeof v !== 'function') return;
      var w = b.crypto;
      var x = w && w.subtle;
      if (!x || typeof x.digest !== 'function') return;
      var x2 = x;

      var y: Promise<RuntimeResponse>;
      try {
        y = v(t.u, { cache: 'no-store' });
      } catch (z) {
        return;
      }

      Promise.resolve(y)
        .then(function (z) {
          if (!z || !z.ok || typeof z.arrayBuffer !== 'function') return null;
          return z.arrayBuffer();
        })
        .then(function (z) {
          if (!z) return null;
          return x2.digest('SHA-256', z);
        })
        .then(function (z) {
          if (!z) return;
          var A = new Uint8Array(z);
          var B = '';
          for (var C = 0; C < A.length; C++) {
            var D = (A[C] || 0).toString(16);
            B += D.length < 2 ? '0' + D : D;
          }
          if (B.toLowerCase() !== t.h.toLowerCase()) n('i' + u, 50, 0.9, 0);
        })
        .catch(function () {});
    }

    function V(): string | null {
      try {
        var t = a.f;
        if (!t || !t.l) return null;
        var u = t.l[0];
        var v = t.l[1];
        if (typeof v !== 'string' || v.length === 0) return null;
        if (u === 1) {
          if (typeof c.querySelector === 'function') {
            var w = v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            var x = c.querySelector('meta[name="' + w + '"]');
            if (x && typeof x.getAttribute === 'function') {
              var y = x.getAttribute('content');
              if (typeof y === 'string' && y.length > 0) return y;
            }
          }
          return null;
        }
        if (u === 2) {
          var z = c.cookie;
          if (typeof z !== 'string' || z.length === 0) return null;
          var A = z.split(';');
          for (var B0 = 0; B0 < A.length; B0++) {
            var C0 = A[B0];
            if (!C0) continue;
            while (C0.length > 0 && (C0.charAt(0) === ' ' || C0.charAt(0) === '\t')) {
              C0 = C0.slice(1);
            }
            while (
              C0.length > 0 &&
              (C0.charAt(C0.length - 1) === ' ' || C0.charAt(C0.length - 1) === '\t')
            ) {
              C0 = C0.slice(0, C0.length - 1);
            }
            var D0 = v + '=';
            if (C0.slice(0, D0.length) === D0) {
              var E0 = C0.slice(D0.length);
              if (E0.length > 0) return E0;
            }
          }
        }
      } catch (t) {}
      return null;
    }

    function L(): void {
      try {
        if (!a.f || !a.f.l) return;
        var t = V();
        if (!t) {
          n('l', 60, 0.8, 0);
          return;
        }
        C = t;
        var u = b.fetch;
        if (typeof u !== 'function') return;
        var v: Promise<RuntimeResponse>;
        try {
          v = u(a.f.e + '/v1/license/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: t, buildId: a.b }),
          });
        } catch (w) {
          return;
        }
        Promise.resolve(v)
          .then(function (w) {
            if (!w || !w.ok || typeof w.json !== 'function') return null;
            return w.json();
          })
          .then(function (w) {
            if (!w || typeof w !== 'object') return;
            if ((w as { valid?: unknown }).valid !== true) n('l', 60, 0.8, 0);
          })
          .catch(function () {});
      } catch (t) {}
    }

    function Y(): void {
      try {
        if (!a.f || !a.f.r) return;
        if (Q) return;
        var t = a.f.r;
        var u = Math.round(e);
        var v = typeof t[0] === 'number' ? t[0] : 30;
        if (u < v) return;
        var w = typeof t[1] === 'number' ? t[1] : 1;
        if (w <= 0) return;
        if (w < 1 && Math.random() >= w) return;
        var x = typeof t[2] === 'number' ? t[2] : 20;
        if (x < 1) x = 1;
        if (x > 100) x = 100;
        var y: Array<{ id: string; score: number }> = [];
        var z = Object.keys(B);
        for (var A = 0; A < z.length && y.length < x; A++) {
          var D = z[A];
          if (D === undefined) continue;
          var E = B[D] || 0;
          if (E <= 0) continue;
          var F = Math.round(E);
          if (F > 100) F = 100;
          if (F < 0) F = 0;
          y.push({ id: D, score: F });
        }
        if (y.length === 0) return;
        var G = b.fetch;
        if (typeof G !== 'function') return;
        var H: Record<string, string> = { 'Content-Type': 'application/json' };
        if (C) H['Authorization'] = 'Bearer ' + C;
        var I = Math.floor(d2());
        if (!(I >= 0)) I = 0;
        X++;
        var Z = X;
        Q = Z;
        var M: unknown = null;
        if (typeof b.setTimeout === 'function') {
          try {
            M = b.setTimeout(function () {
              if (Q === Z) Q = 0;
            }, 10000);
          } catch (w) {}
        }
        var J: Promise<RuntimeResponse>;
        try {
          J = G(a.f.e + '/v1/report', {
            method: 'POST',
            headers: H,
            body: JSON.stringify({ buildId: a.b, signals: y, score: u, ts: I }),
            keepalive: true,
          });
        } catch (K) {
          if (Q === Z) Q = 0;
          if (M !== null && typeof b.clearTimeout === 'function') {
            try {
              b.clearTimeout(M);
            } catch (W) {}
          }
          return;
        }
        Promise.resolve(J)
          .then(function (q) {
            if (Q === Z) {
              Q = 0;
              if (M !== null && typeof b.clearTimeout === 'function') {
                try {
                  b.clearTimeout(M);
                } catch (W) {}
              }
            }
            if (!q || !q.ok) return;
            for (var K0 = 0; K0 < y.length; K0++) {
              var L0 = y[K0];
              if (L0) delete B[L0.id];
            }
          })
          .catch(function () {
            if (Q !== Z) return;
            Q = 0;
            if (M !== null && typeof b.clearTimeout === 'function') {
              try {
                b.clearTimeout(M);
              } catch (W) {}
            }
          });
      } catch (t) {}
    }

    function R(): void {
      try {
        if (!a.f || !a.f.r) return;
        if (typeof b.setTimeout !== 'function') return;
        var t = a.f.r;
        var u = typeof t[3] === 'number' ? t[3] : 30000;
        if (u < 1000) u = 1000;
        try {
          b.setTimeout(function () {
            try {
              Y();
            } catch (w) {}
            R();
          }, u);
        } catch (w) {}
      } catch (t) {}
    }

    function q2(): void {
      if (typeof b.setTimeout !== 'function') return;
      var t = b.setTimeout;
      try {
        t.call(
          b,
          function () {
            try {
              if (a.p && a.p[0]) {
                if (
                  typeof b.outerWidth === 'number' &&
                  typeof b.innerWidth === 'number' &&
                  typeof b.outerHeight === 'number' &&
                  typeof b.innerHeight === 'number' &&
                  b.outerWidth - b.innerWidth > 160 &&
                  b.outerHeight - b.innerHeight > 160
                ) {
                  n('e', 20, 0.5, 0);
                }
              }
            } catch (u) {}

            try {
              if (a.p && a.p[3] && b.navigator && b.navigator.webdriver === true) {
                n('a', 45, 0.6, 0);
              }
            } catch (u) {}

            try {
              if (a.p && a.p[1]) {
                t.call(
                  b,
                  function () {
                    try {
                      var u = d();
                      debugger;
                      if (d() - u > 1000) n('t', 40, 0.7, 0);
                    } catch (u) {}
                  },
                  1200,
                );
              }
            } catch (u) {}

            try {
              if (a.p && a.p[2] && Array.isArray(a.i)) {
                for (var y = 0; y < a.i.length; y++) {
                  var z = a.i[y];
                  if (z) {
                    try {
                      s(z, y);
                    } catch (w) {}
                  }
                }
              }
            } catch (u) {}

            try {
              var E = a.p ? a.p[4] : 0;
              if (typeof E !== 'number' || E < 0) E = 0;
              if (E > 32) E = 32;
              for (var F = 0; F < E; F++) {
                try {
                  n('d' + F, 0, 0, 1);
                } catch (w) {}
              }
            } catch (u) {}
          },
          0,
        );
      } catch (u) {}
    }

    q2();
    if (a.f) {
      try {
        L();
      } catch (t) {}
      if (a.f.r) {
        try {
          R();
        } catch (t) {}
      }
    }
  } catch (t) {}
}

export { r as runtimeEntry };
