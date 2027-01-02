// The shared corpus. Expected values are written by hand from the contract in
// atto-spec language/select-arms-portable-v1.md, not recorded from a compiler.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const channels = `  val Channel<int> a = Channel.new<int>(4);
  val Channel<int> b = Channel.new<int>(4);
  val Channel<bool> ok = Channel.new<bool>(2);
`;
const main = (body, head = channels) => `pub susp fnc main(): int {\n${head}${body}}\n`;
const pick = (writes, arms, rest = '  return r;\n') =>
  main(`${writes}  const int r = await select<int> {\n${arms}  };\n${rest}`);
const nine = Array.from({length: 9}, (_, i) => i);
const value = {}, reject = {}, fault = {};

// Arm introducers. case, when, upon and ready mean the same thing.
for (const word of ['case', 'when', 'upon', 'ready', 'once'])
  value[`introducer-${word}`] = [42, pick('  writech a, 42;\n', `    ${word} a >> val n -> n;\n`)];
value['introducers-are-contextual'] = [42, main(`  writech ready, 42;
  const int upon = await select<int> { ready ready >> val once -> once; };
  return upon;
`, '  val Channel<int> ready = Channel.new<int>(1);\n')];
value['over-end'] = [42, main(`  writech a, 42;
  const int r = await select<int> over
    case a >> val n -> n,
    when b >> val m -> m
  end;
  return r;
`)];
value['first-ready-in-source-order'] = [1, pick('  writech b, 2;\n  writech a, 1;\n',
  '    when a >> val n -> n;\n    when b >> val n -> n;\n')];
value['binding-forms'] = [42, main(`  a << 10; a << 11; b << 12;
  ok << true;
  const int w = await select { case a >> val int n -> n };
  const int x = await select { case a >> let n: i64 -> n };
  const int y = await select { when readch b: int n -> n };
  const int z = await select { upon ok >> _ -> 9 };
  return w + x + y + z;
`)];
value['caret-block'] = [42, pick('  writech a, 41;\n', '    case a >> val n -> { ^ n + 1; }\n    case b >> val n -> { return n; }\n')];
value['default-on-miss'] = [42, pick('', '    case a >> val n -> n;\n    default: -> 42;\n')];
value['default-loses-to-ready'] = [42, pick('  writech a, 42;\n', '    case a >> val n -> n;\n    default -> 0;\n')];
value['select-bool'] = [42, main(`  writech a, 5;
  const Future<bool> f = select<bool> { case a >> val n -> n > 4; };
  const bool big = await f;
  return if big then 42 else 0 fi;
`)];

// A pending select commits at the write that satisfies it, not at the await.
value['commits-at-write'] = [2, main(`  const Future<int> f = select<int> { case a >> val n -> n; case b >> val n -> n; };
  writech b, 2;
  writech a, 1;
  const int r = await f;
  return r;
`)];
value['oldest-wait-first'] = [12, main(`  const Future<int> f = select<int> { case a >> val n -> n; };
  const Future<int> g = select<int> { case a >> val n -> n; };
  writech a, 1;
  writech a, 2;
  const int second = await g;
  const int first = await f;
  return first * 10 + second;
`)];
value['pending-frees-capacity'] = [6, main(`  const Future<int> f = select<int> { case one >> val n -> n; };
  writech one, 1;
  writech one, 5;
  const int r = await f;
  const int q = await select<int> { case one >> val n -> n; };
  return r + q;
`, '  val Channel<int> one = Channel.new<int>(1);\n')];
value['group-does-not-hold-partial-input'] = [12, main(`  const Future<int> f = select<int> { when<all>(a >> val x, b >> val y) -> x + y; };
  writech a, 5;
  const int g = await select<int> { case a >> val x -> x; };
  writech a, 6;
  writech b, 1;
  const int r = await f;
  return r + g;
`)];
value['await-discards-value'] = [7, main(`  writech a, 1;
  writech a, 7;
  await select<int> { case a >> val n -> n; };
  return await select<int> { case a >> val n -> n; };
`)];

// Combinations.
value['all-takes-every-input'] = [42, pick('  writech ok, true;\n  writech a, 41;\n',
  '    when<all>(a >> val n, ok >> val yes) -> { if yes then ^ n + 1; fi ^ n - 1; };\n')];
value['all-false-payload'] = [42, pick('  writech ok, false;\n  writech a, 43;\n',
  '    upon<all>(ok >> val yes, a >> val n) -> if yes then n + 1 else n - 1 fi;\n')];
value['all-falls-through-when-incomplete'] = [7, pick('  writech a, 1;\n  writech ok, true;\n',
  '    when<all>(a >> val x, b >> val y) -> x + y;\n    case ok >> _ -> 7;\n')];
value['any-keeps-loser'] = [42, pick('  writech a, 2;\n  writech b, 40;\n',
  '    when<any>(a >> val x, b >> val y) -> { if selected(x) then ^ x; fi ^ 1000; };\n',
  '  const int q = await select<int> { case b >> val n -> n; };\n  return r + q;\n')];
value['quorum-first-in-source-order'] = [42, pick('  writech b, 40;\n  writech ok, false;\n',
  `    case<quorum=2>(a >> val x, ok >> val yes, b >> val y) -> {
      if selected(x) then ^ 0; fi
      if selected(yes) && !yes then
        if selected(y) then ^ y + 2; fi
        ^ 1;
      fi
      ^ 3;
    };
`)];
value['quorum-full'] = [42, pick('  writech a, 40;\n  writech b, 2;\n',
  '    ready<quorum=2>(a >> val x, b >> val y) -> x + y;\n')];
value['selected-refines-else'] = [42, pick('  writech b, 42;\n',
  '    when<any>(a >> val x, b >> val y) -> if !selected(y) then 0 else y fi;\n')];
value['selected-refines-or'] = [42, pick('  writech b, 5;\n',
  '    when<any>(a >> val x, b >> val y) -> if !selected(y) || y < 5 then 0 else y + 37 fi;\n')];

// Policies. Each arm here activates once, so a valid bound is always met.
value['policies'] = [42, main(`  a << 1; a << 2; a << 3; a << 4; a << 32;
  const int v = await select<int> { once<count=2> a >> val n -> n; };
  const int w = await select<int> { ready<rl=100, per=1s, burst=20> a >> val n -> n; };
  const int x = await select<int> { case<limit=1, cooldown=250ms> a >> val n -> n; };
  const int y = await select<int> { upon<rl=1> a >> val n -> n; };
  const int z = await select<int> { when<any, limit=3>(a >> val n, b >> _) -> if selected(n) then n else 0 fi; };
  return v + w + x + y + z;
`, `  val Channel<int> a = Channel.new<int>(8);\n  val Channel<int> b = Channel.new<int>(1);\n`)];

// Expressions keep checked int arithmetic and left-to-right laziness.
value['lazy-and'] = [42, pick('  writech a, 9223372036854775807;\n',
  '    case a >> val n -> if n < 0 && n + 1 > 0 then 0 else 42 fi;\n')];
value['lazy-or'] = [42, pick('  writech a, 9223372036854775807;\n',
  '    case a >> val n -> if n > 0 || n + 1 > 0 then 42 else 0 fi;\n')];
value['word-operators'] = [42, pick('  writech a, 5;\n',
  '    case a >> val n -> if n > 1 and n < 9 and (n == 0 or n == 5) then 42 else 0 fi;\n')];
value['lazy-if'] = [42, pick('  writech a, 9223372036854775807;\n',
  '    case a >> val n -> { if n == 9223372036854775807 then ^ 42; else ^ n + 1; fi };\n')];
value['comparisons'] = [63, pick('  writech a, 3;\n',
  `    case a >> val n ->
      (if n == 3 then 1 else 0 fi) + (if n != 4 then 2 else 0 fi) + (if n < 4 then 4 else 0 fi)
      + (if n <= 3 then 8 else 0 fi) + (if n > 2 then 16 else 0 fi) + (if n >= 3 then 32 else 0 fi);
`)];
value['bool-values'] = [42, main(`  const bool t = !false;
  writech ok, t == true && !(t != true);
  const bool r = await select { case ok >> val v -> if v then v || false else v fi };
  return if r then 42 else 0 fi;
`)];
value['int-limits'] = [42, pick('  writech a, -9_223_372_036_854_775_808;\n', '    case a >> val n -> n + 9223372036854775807 + 43;\n')];
value['precedence'] = [42, pick('  writech a, 4;\n', '    case a >> val n -> 2 + n * -(-10);\n')];
fault['overflow-add'] = pick('  writech a, 9223372036854775807;\n', '    case a >> val n -> n + 1;\n');
fault['overflow-negate'] = pick('  writech a, -9223372036854775808;\n', '    case a >> val n -> -n;\n');
fault['overflow-multiply'] = pick('  writech a, 4611686018427387904;\n', '    case a >> val n -> n * 2;\n');
fault['overflow-in-discarded-value'] = main(`  writech a, 9223372036854775807;
  await select<int> { case a >> val n -> n + 1; };
  return 0;
`);
fault['overflow-in-write'] = main(`  const int big = 9223372036854775807;
  writech a, big + 1;
  writech b, 1;
  return await select<int> { case b >> val n -> n; };
`);

const arm = (text, writes = '  writech a, 1;\n') => pick(writes, `    ${text}\n`);
Object.assign(reject, {
  'spaced-receive': ['SYNTAX', arm('case a > > val n -> n;')],
  'fat-arrow': ['SYNTAX', arm('case a >> val n => n;')],
  'double-arrow': ['SYNTAX', arm('case a >> val n -> -> n;')],
  'const-receive': ['SYNTAX', arm('case a >> const n -> n;')],
  'unknown-introducer': ['SYNTAX', arm('whenever a >> val n -> n;')],
  'block-without-return': ['SYNTAX', arm('case a >> val n -> { n; };')],
  'block-missing-path': ['SYNTAX', arm('case a >> val n -> { if n > 1 then ^ n; fi };')],
  'default-not-last': ['SYNTAX', arm('default: -> 1; case a >> val n -> n;')],
  'two-defaults': ['SYNTAX', arm('default: -> 1; default: -> 2;')],
  'no-arms': ['SYNTAX', arm('')],
  'missing-separator': ['SYNTAX', arm('case a >> val n -> n case b >> val n -> n;')],
  'chained-comparison': ['SYNTAX', arm('case a >> val n -> if 0 < n < 2 then 1 else 0 fi;')],
  'retired-nb': ['SYNTAX', main('  const int r = nb select<int> { case a >> val n -> n; };\n  return r;\n')],
  'truncated': ['SYNTAX', main('').slice(0, -2) + '  const int r = await select<int> { case a\n'],
  'no-select': ['SYNTAX', main('  return 1;\n')],
  'type-binding': ['TYPE', arm('case a >> val bool n -> 1;')],
  'type-int-as-bool': ['TYPE', arm('case a >> val n -> if n then 1 else 0 fi;')],
  'type-bool-add': ['TYPE', arm('case ok >> val n -> n + 1;')],
  'type-bool-order': ['TYPE', arm('case ok >> val n -> if n < true then 1 else 0 fi;')],
  'type-arm-result': ['TYPE', arm('case a >> val n -> n > 0;')],
  'type-arm-mismatch-inferred': ['TYPE', main('  writech a, 1;\n  const int r = await select { case a >> val n -> n; case ok >> val v -> v; };\n  return r;\n')],
  'type-write': ['TYPE', main('  writech ok, 1;\n  return await select<int> { case a >> val n -> n; };\n')],
  'type-channel-constructor': ['TYPE', main('  val Channel<int> c = Channel.new<bool>(1);\n  return 1;\n')],
  'type-literal-range': ['TYPE', arm('case a >> val n -> 9223372036854775808;')],
  'type-future-as-int': ['TYPE', main('  writech a, 1;\n  const int r = select<int> { case a >> val n -> n; };\n  return r;\n')],
  'scope-binding-escapes': ['SCOPE', pick('  writech a, 1;\n', '    case a >> val n -> n;\n', '  return n;\n')],
  'scope-other-arm': ['SCOPE', arm('case a >> val n -> n; case b >> val m -> n;')],
  'scope-shadow': ['SCOPE', arm('case a >> val b -> b;')],
  'scope-duplicate-binding': ['SCOPE', arm('when<all>(a >> val n, b >> val n) -> n;')],
  'scope-await-twice': ['SCOPE', main('  writech a, 1;\n  const Future<int> f = select<int> { case a >> val n -> n; };\n  const int x = await f;\n  const int y = await f;\n  return x + y;\n')],
  'group-repeats-channel': ['GROUP', arm('when<all>(a >> val n, a >> val m) -> n + m;')],
  'group-of-one': ['GROUP', arm('when<all>(a >> val n) -> n;')],
  'group-quorum-too-large': ['GROUP', arm('when<quorum=3>(a >> val n, b >> val m) -> 1;')],
  'group-without-mode': ['GROUP', arm('when (a >> val n, b >> val m) -> 1;')],
  'policy-empty': ['POLICY', arm('case<> a >> val n -> n;')],
  'policy-duplicate': ['POLICY', arm('ready<limit=1, limit=2> a >> val n -> n;')],
  'policy-two-modes': ['POLICY', arm('when<all, any>(a >> val n, b >> val m) -> 1;')],
  'policy-unknown': ['POLICY', arm('ready<retry=1> a >> val n -> n;')],
  'policy-zero-count': ['POLICY', arm('once<count=0> a >> val n -> n;')],
  'policy-zero-quorum': ['POLICY', arm('when<quorum=0>(a >> val n, b >> val m) -> 1;')],
  'policy-limit-on-once': ['POLICY', arm('once<limit=1> a >> val n -> n;')],
  'policy-count-on-case': ['POLICY', arm('case<count=1> a >> val n -> n;')],
  'policy-per-without-rl': ['POLICY', arm('ready<per=1s> a >> val n -> n;')],
  'policy-burst-over-rl': ['POLICY', arm('ready<rl=2, burst=3> a >> val n -> n;')],
  'policy-duration-unit': ['POLICY', arm('ready<rl=2, per=1> a >> val n -> n;')],
  'policy-duration-range': ['POLICY', arm('ready<rl=2, per=9999999h> a >> val n -> n;')],
  'unproven-any': ['UNPROVEN', arm('when<any>(a >> val n, b >> val m) -> n;')],
  'unproven-after-guard': ['UNPROVEN', arm('when<any>(a >> val n, b >> val m) -> { if selected(n) then ^ n; fi ^ n; };')],
  'unproven-or': ['UNPROVEN', arm('when<any>(a >> val n, b >> val m) -> if selected(n) || n > 0 then 1 else 0 fi;')],
  'unproven-other-input': ['UNPROVEN', arm('when<quorum=1>(a >> val n, b >> val m) -> if selected(n) then m else 0 fi;')],
  'selected-on-all': ['UNPROVEN', arm('when<all>(a >> val n, b >> val m) -> if selected(n) then n else 0 fi;')],
  'unused-future': ['UNUSED_FUTURE', main('  writech a, 1;\n  const Future<int> f = select<int> { case a >> val n -> n; };\n  return 1;\n')],
  'bare-select': ['UNUSED_FUTURE', main('  writech a, 1;\n  select<int> { case a >> val n -> n; };\n  return 1;\n')],
  'write-would-block': ['WOULD_BLOCK', main('  writech c, 1;\n  writech c, 2;\n  return await select<int> { case c >> val n -> n; };\n', '  val Channel<int> c = Channel.new<int>(1);\n')],
  'never-ready': ['NEVER_READY', arm('case b >> val n -> n;')],
  'never-ready-quorum': ['NEVER_READY', arm('when<quorum=2>(a >> val n, b >> val m) -> 1;')],
  'unsupported-write-arm': ['UNSUPPORTED', arm('case a << 1 -> 1;')],
  'unsupported-counted': ['UNSUPPORTED', main('  return await select(2) { case a >> val n -> n; };\n')],
  'unsupported-dynamic': ['UNSUPPORTED', main('  return await select live from plan;\n')],
  'unsupported-try': ['UNSUPPORTED', main('  const int r = try select<int> { case a >> val n -> n; };\n  return r;\n')],
  'unsupported-void': ['UNSUPPORTED', main('  await select<void> { case a >> _ -> 1; };\n  return 1;\n')],
  'unsupported-unbuffered': ['UNSUPPORTED', main('  return 1;\n', '  val Channel<int> c = Channel.new<int>(0);\n')],
  'limit-group': ['LIMIT', main(`  return await select<int> { when<any>(${Array.from({length: 17}, (_, i) => `c${i} >> _`).join(', ')}) -> 1; };\n`,
    Array.from({length: 17}, (_, i) => `  val Channel<int> c${i} = Channel.new<int>(1);\n`).join(''))],
  'limit-nesting': ['LIMIT', arm(`case a >> val n -> ${'('.repeat(80)}n${')'.repeat(80)};`)],
  'limit-operators': ['LIMIT', arm(`case a >> val n -> n${' + 1'.repeat(257)};`)],
  'limit-captures': ['LIMIT', main(nine.map(i => `  writech c${i}, 1;\n`).join('') +
    `  return await select<int> { when<all>(${nine.map(i => `c${i} >> val v${i}`).join(', ')}) -> if v0 == 1 then ${nine.slice(1).map(i => `v${i}`).join(' + ')} else 0 fi; };\n`,
    nine.map(i => `  val Channel<int> c${i} = Channel.new<int>(1);\n`).join(''))],
  'limit-capacity': ['LIMIT', main('  return 1;\n', '  val Channel<int> c = Channel.new<int>(257);\n')],
});

const wide = Array.from({length: 16}, (_, i) => i);
value['group-of-sixteen'] = [136, main(
  wide.map(i => `  writech c${i}, ${i + 1};\n`).join('') +
  `  return await select<int> { when<all>(${wide.map(i => `c${i} >> val v${i}`).join(', ')}) ->\n    (if v0 == 1 then v0 else 0 fi) + ${wide.slice(1).map(i => `v${i}`).join(' + ')}; };\n`,
  wide.map(i => `  val Channel<int> c${i} = Channel.new<int>(1);\n`).join(''))];

// Loops. An arm's limit and a select's turn belong to the nearest loop activation.
const loop = (body, before = '', after = '') => main(`${before}  let total = 0;\n${body}${after}  return total;\n`);
const fill = '  a << 1; a << 2; a << 3; b << 10; b << 20; b << 30;\n';
const both = policy => `select<int>${policy} { case a >> val n -> n; case b >> val n -> n; }`;
value['loop-for-range'] = [6, loop('  for i in 0..3 { a << i + 1; set total += await select<int> { case a >> val n -> n; }; }\n')];
value['loop-for-inclusive'] = [10, loop('  for i in 1..=4 { a << i; set total += await select<int> { case a >> val n -> n; }; }\n')];
value['loop-for-empty'] = [5, loop('  for i in 3..3 { a << i; set total += await select<int> { case a >> val n -> n; }; }\n  set total <- 5;\n')];
value['loop-while'] = [3, loop('  while total < 3 { a << 1; set total += await select<int> { case a >> val n -> n; }; }\n')];
value['loop-until-break'] = [6, loop(`  loop {
    const int n = await select<int> first { case a >> val n -> n; upon ok >> _ -> -1; };
    if n == -1 then break; fi
    set total += n;
  }
`, '  a << 1; a << 2; a << 3; ok << true;\n')];
value['loop-continue'] = [4, loop(`  for i in 0..3 {
    a << i + 1;
    const int n = await select<int> { case a >> val n -> n; };
    if n == 2 { continue; }
    set total += n;
  }
`)];
value['loop-do-end'] = [3, loop('  for i in 0..3 do a << 1; set total += await select<int> { case a >> val n -> n; }; end\n')];
value['loop-do-done'] = [2, loop('  while total < 2 do a << 1; set total += await select<int> { case a >> val n -> n; }; done;\n')];
value['loop-do-if'] = [1, loop('  loop do { a << 1; set total += await select<int> { case a >> val n -> n; }; do if total == 1 then break; fi; }\n')];
value['loop-set-forms'] = [18, loop(`  set total++; set ++total; set total--; set --total;
  set total <- 5; set total -= 2; set total *= 6;
  const int r = await select<int> { default: -> 0; };
  set total += r;
`)];
value['loop-set-keeps-capture'] = [1, loop(`  set total <- 1;
  const Future<int> f = select<int> { case a >> _ -> total; };
  set total <- 9;
  a << 5;
  set total <- await f;
`)];
// a 1, b 10, a 2, b 20: fair continues after the last winner. First restarts at the top.
value['loop-fair-alternates'] = [33, loop(`  for i in 0..4 { set total += await ${both('')}; }\n`, fill)];
value['loop-fair-written'] = [33, loop(`  for i in 0..4 { set total += await ${both(' fair')}; }\n`, fill)];
value['loop-first-restarts'] = [16, loop(`  for i in 0..4 { set total += await ${both(' first')}; }\n`, fill)];
value['loop-default-keeps-turn'] = [31, loop(`  for i in 0..3 {
    if i == 2 then break; fi
    set total += await select<int> { case a >> val n -> n; case b >> val n -> n; default: -> 100; };
  }
  for i in 0..2 {
    const int r = await select<int> { case a >> val n -> n; case b >> val n -> n; default: -> 10; };
    set total += r;
  }
`, '  a << 1; b << 10;\n')];
// once wins on the first pass only, then the other arm takes what is left.
value['loop-once'] = [121, loop(`  for i in 0..3 {
    set total *= 10;
    set total += await select<int> first { once a >> val n -> n; case b >> val n -> n; };
  }
`, '  a << 1; a << 9; b << 2; b << 1;\n')];
value['loop-once-count'] = [112, loop(`  for i in 0..3 {
    set total *= 10;
    set total += await select<int> first { once<count=2> a >> _ -> 1; case<limit=1> b >> _ -> 2; };
  }
`, '  a << 1; a << 1; a << 1; b << 2;\n')];
value['loop-once-group'] = [15, loop(`  for i in 0..2 {
    set total += await select<int> first { once<all>(a >> val x, b >> val y) -> x + y; case a >> val n -> n; };
  }
`, '  a << 1; a << 4; b << 10; b << 10;\n')];
// The inner once is fresh on every outer pass: 1 + 5, then 1 + 5.
value['loop-nested-once-resets'] = [12, loop(`  for i in 0..2 {
    for j in 0..2 {
      set total += await select<int> first { once a >> _ -> 1; default: -> 5; };
    }
  }
`, '  a << 1; a << 1; a << 1; a << 1;\n')];
value['loop-outer-once-spans-inner'] = [16, loop(`  for i in 0..2 {
    for j in 0..2 { set total += 2; }
    set total += await select<int> first { once a >> _ -> 1; default: -> 7; };
  }
`, '  a << 1; a << 1;\n')];
value['loop-pending-in-pass'] = [6, loop(`  for i in 1..=3 {
    const Future<int> f = select<int> { case a >> val n -> n; };
    a << i;
    set total += await f;
  }
`)];
value['loop-future-from-outside'] = [6, loop(`  const Future<int> f = select<int> { case a >> val n -> n; };
  for i in 1..=2 { a << i * 2; }
  set total += await f;
  set total += await select<int> { case a >> val n -> n; };
`)];
value['loop-local-channel'] = [3, loop(`  for i in 0..3 {
    val Channel<int> c = Channel.new<int>(1);
    c << 1;
    set total += await select<int> { case c >> val n -> n; };
  }
`)];
value['loop-break-inner-only'] = [3, loop(`  for i in 0..3 {
    loop { if i >= 0 then break; fi }
    a << 1;
    set total += await select<int> { case a >> val n -> n; };
  }
`)];
value['loop-range-limits'] = [1, loop(`  for i in 9223372036854775807..=9223372036854775807 { set total++; }
  for i in 0..-9223372036854775808 { set total++; }
  await select<int> { default: -> 0; };
`)];
value['loop-names-free-after'] = [42, loop('  for i in 0..1 { const int x = 1; a << x; }\n  const int i = 20; const int x = 21;\n  set total <- await select<int> { case a >> val n -> n + i + x; };\n')];
value['loop-select-never-run'] = [0, loop('  while false { await select<int> { case a >> val n -> n; }; }\n')];
fault['loop-overflow'] = loop('  for i in 0..2 { set total += 9223372036854775807; await select<int> { default: -> 0; }; }\n');

const pass = body => loop(`  for i in 0..2 { ${body} }\n`, '  a << 1; a << 2;\n');
Object.assign(reject, {
  'loop-once-exhausted': ['EXHAUSTED', pass('set total += await select<int> { once a >> val n -> n; };')],
  'loop-limits-exhausted': ['EXHAUSTED', loop('  for i in 0..3 { set total += await select<int> { once a >> val n -> n; case<limit=1> b >> val n -> n; }; }\n', fill)],
  'loop-never-ready': ['NEVER_READY', pass('set total += await select<int> { case b >> val n -> n; };')],
  'loop-runs-dry': ['NEVER_READY', loop('  loop { set total += await select<int> { case a >> val n -> n; }; }\n', '  a << 1;\n')],
  'loop-would-block': ['WOULD_BLOCK', loop('  for i in 0..5 { a << i; }\n  await select<int> { case a >> val n -> n; };\n')],
  'loop-endless': ['LIMIT', loop('  loop { }\n  await select<int> { default: -> 0; };\n')],
  'loop-too-long': ['LIMIT', loop('  for i in 0..1000000 { set total++; }\n  await select<int> { default: -> 0; };\n')],
  'loop-rate': ['UNSUPPORTED', pass('set total += await select<int> { ready<rl=3, per=1s> a >> val n -> n; };')],
  'loop-cooldown': ['UNSUPPORTED', pass('set total += await select<int> { case<cooldown=1s> a >> val n -> n; };')],
  'loop-await-outer': ['SCOPE', loop('  const Future<int> f = select<int> { case a >> val n -> n; };\n  for i in 0..1 { set total += await f; }\n', '  a << 1;\n')],
  'loop-unused-future': ['UNUSED_FUTURE', pass('const Future<int> f = select<int> { case a >> val n -> n; };')],
  'loop-break-drops-future': ['UNUSED_FUTURE', pass('const Future<int> f = select<int> { case a >> val n -> n; }; if i == 1 then break; fi set total += await f;')],
  'loop-checks-skipped-code': ['TYPE', loop('  while false { set total <- true; }\n  await select<int> { default: -> 0; };\n')],
  'loop-checks-after-break': ['SCOPE', pass('if true then break; fi set total += missing; await select<int> { default: -> 0; };')],
  'loop-name-escapes': ['SCOPE', loop('  for i in 0..1 { }\n  set total <- i;\n')],
  'loop-variable-fixed': ['TYPE', pass('set i++;')],
  'loop-set-const': ['TYPE', loop('  const int x = 1;\n  set x <- 2;\n')],
  'loop-set-val': ['TYPE', loop('  val int x = 1;\n  set x++;\n')],
  'loop-set-equals': ['SYNTAX', loop('  set total = 2;\n')],
  'loop-set-bool-add': ['TYPE', loop('  let t = true;\n  set t += 1;\n')],
  'loop-condition-int': ['TYPE', loop('  while total { }\n')],
  'loop-range-bool': ['TYPE', loop('  for i in 0..true { }\n')],
  'loop-condition-overflows': ['UNSUPPORTED', loop('  while 9223372036854775807 + 1 > 0 { }\n')],
  'loop-break-outside': ['SYNTAX', loop('  break;\n')],
  'loop-return-inside': ['UNSUPPORTED', pass('return 1;')],
  'loop-conditional-write': ['UNSUPPORTED', pass('if i == 1 then a << 1; fi')],
  'loop-counted-for': ['UNSUPPORTED', loop('  for let i = 0; i < 2; set i++ { }\n')],
  'loop-trailing-while': ['UNSUPPORTED', loop('  loop { break; } while (total < 3);\n')],
  'loop-unclosed': ['SYNTAX', 'pub susp fnc main(): int {\n  loop {\n'],
  'loop-reserved-name': ['SYNTAX', main('  const int loop = 1;\n')],
});

// Guards. A false guard turns its arm off for one select.
for (const word of ['case', 'when', 'upon', 'ready', 'once'])
  value['guard-' + word] = [42, pick('  a << 1; b << 42;\n',
    '    ' + word + '<guard=false> a >> val n -> n;\n    ' + word + '<guard=true> b >> val n -> n;\n')];
value['guard-off-keeps-message'] = [42, pick('  a << 40; b << 2;\n',
  '    case<guard=false> a >> val n -> n;\n    case b >> val n -> n;\n',
  '  const int q = await select<int> { case a >> val n -> n; };\n  return r + q;\n')];
value['guard-off-default'] = [42, pick('  a << 1;\n', '    case<guard=false> a >> val n -> n;\n    default: -> 42;\n')];
value['guard-expressions'] = [1111, main(`  const int open = 2;
  a << 1; a << 10; a << 100; a << 1000;
  const int w = await select<int> { case<guard=open < 3 && open <= 2> a >> val n -> n; };
  const int x = await select<int> { case<guard=open >= 2> a >> val n -> n; };
  const int y = await select<int> { case<guard=(open > 1) and !(open == 5)> a >> val n -> n; };
  const int z = await select<int> { case<guard=if (open > 1) then true else false fi> a >> val n -> n; };
  return w + x + y + z;
`)];
value['guard-received-value'] = [7, pick('  a << 5; b << 7;\n  const int k = await select<int> { case a >> val n -> n; };\n',
  '    case<guard=k != 5> b >> _ -> 0;\n    case<guard=k == 5> b >> val n -> n;\n')];
// The guard is read at the select. Changing its name later does nothing.
value['guard-read-at-select'] = [42, main(`  let on = true;
  const Future<int> f = select<int> { case<guard=on> a >> val n -> n; };
  set on <- false;
  const Future<int> g = select<int> { case<guard=on> a >> _ -> 0; case b >> val n -> n; };
  set on <- true;
  a << 40; a << 9; b << 2;
  const int x = await f;
  const int y = await g;
  return x + y;
`)];
value['guard-group'] = [15, pick('  a << 5; b << 10;\n',
  '    when<all, guard=false>(a >> val x, b >> val y) -> 0;\n    when<guard=true, quorum=2>(a >> val x, b >> val y) -> x + y;\n')];
value['guard-limit'] = [42, pick('  a << 42;\n', '    case<guard=true, limit=1> a >> val n -> n;\n')];
// Off on pass 0, so the one win is still there on pass 1.
value['guard-keeps-once'] = [212, loop(`  for i in 0..3 {
    set total *= 10;
    set total += await select<int> first { once<guard=(i > 0)> a >> _ -> 1; case b >> _ -> 2; };
  }
`, '  a << 1; a << 1; b << 1; b << 1;\n')];
// Pass 1 would be b's turn. It is off, a wins again, and pass 2 is b's turn.
value['guard-keeps-turn'] = [1122, loop(`  for i in 0..4 {
    set total *= 10;
    set total += await select<int> { case a >> _ -> 1; case<guard=i != 1> b >> _ -> 2; };
  }
`, '  a << 1; a << 1; b << 1; b << 1;\n')];
// On pass 0 the first arm is off and default wins. Pass 1 is still the first arm's turn.
value['guard-default-keeps-turn'] = [312, loop(`  for i in 0..3 {
    set total *= 10;
    set total += await select<int> { case<guard=i != 0> a >> _ -> 1; case b >> _ -> 2; default: -> 3; };
    a << 1;
    b << 1;
  }
`)];
// One job is open at a time. A start is 3 and a finish is 1: start, finish, start.
value['guard-open-jobs'] = [313, loop(`  let open = 0;
  for i in 0..3 {
    const int change = await select<int> first { case<guard=open < 1> a >> _ -> 1; case b >> _ -> -1; };
    set open += change;
    set total <- total * 10 + change + 2;
  }
`, '  a << 1; a << 1; b << 1;\n')];
Object.assign(reject, {
  'guard-int': ['TYPE', arm('case<guard=1> a >> val n -> n;')],
  'guard-bare-greater': ['TYPE', arm('case<guard=1 > 0> a >> val n -> n;')],
  'guard-no-value': ['SYNTAX', arm('case<guard> a >> val n -> n;')],
  'guard-empty': ['SYNTAX', arm('case<guard=> a >> val n -> n;')],
  'guard-chained': ['SYNTAX', arm('case<guard=1 < 2 < 3> a >> val n -> n;')],
  'guard-on-default': ['SYNTAX', arm('default<guard=true>: -> 1;')],
  'guard-twice': ['POLICY', arm('case<guard=true, guard=true> a >> val n -> n;')],
  'guard-unknown-name': ['SCOPE', arm('case<guard=ready> a >> val n -> n;')],
  'guard-own-value': ['SCOPE', arm('case<guard=n == 1> a >> val n -> n;')],
  'guard-selected': ['UNPROVEN', arm('when<any, guard=selected(n)>(a >> val n, b >> _) -> 1;')],
  'guard-await': ['UNSUPPORTED', arm('case<guard=await f> a >> val n -> n;')],
  'guard-overflows': ['UNSUPPORTED', arm('case<guard=9223372036854775807 + 1 < 0> a >> val n -> n;')],
  'guard-all-off': ['EXHAUSTED', arm('case<guard=false> a >> val n -> n;')],
  'guard-off-or-spent': ['EXHAUSTED', loop('  for i in 0..2 { set total += await select<int> { once a >> val n -> n; case<guard=false> b >> val n -> n; }; }\n', '  a << 1; a << 1; b << 1;\n')],
  'guard-off-other-empty': ['NEVER_READY', arm('case<guard=false> a >> val n -> n; case b >> val n -> n;')],
  'guard-checked-unrun': ['TYPE', loop('  while false { set total += await select<int> { case<guard=1> a >> val n -> n; }; }\n')],
});

// Conditions that open with `do`. Each body gives x when a won and 7 when b won, so both paths run.
const twice = body => main(`  a << 5;
  const int r = await select<int> { when<any>(a >> val x, b >> val y) -> ${body}; };
  b << 7;
  const int q = await select<int> { when<any>(a >> val x, b >> val y) -> ${body}; };
  return r * 10 + q;
`);
for (const [name, body] of Object.entries({
  arm: '{ if selected(x) do ^ x; fi if selected(y) do ^ y; fi ^ 0; }',
  else: '{ if selected(x) do ^ x; else ^ 7; fi }',
  'else-do': '{ if selected(x) do ^ x; else do ^ 7; fi }',
  'else-do-nested': '{ if selected(x) do ^ x; else do\n      if selected(y) do ^ y; fi\n      ^ 0; fi }',
  'else-prefixed': '{ if selected(x) do ^ x; else do if selected(y) then ^ y; fi ^ 0; fi }',
  'else-line-prefixed': '{ if selected(x) do ^ x; else\n      do if selected(y) then ^ y; fi ^ 0; fi }',
  prefixed: '{ do if selected(x) then ^ x; fi ^ 7; }',
  'then-else-prefixed': '{ if selected(x) then ^ x; else do if selected(y) then ^ y; fi ^ 0; fi }',
  'inside-then': '{ if !selected(x) then if selected(y) do ^ y; fi ^ 0; else ^ x; fi }',
})) value[`do-${name}`] = [57, twice(body)];
value['do-break'] = [3, loop('  for i in 0..9 { if i == 3 do break; fi set total += await select<int> { default: -> 1; }; }\n')];
value['do-continue'] = [8, loop('  for i in 0..9 { if i == 3 do continue; fi; set total += await select<int> { default: -> 1; }; }\n')];
Object.assign(reject, {
  'do-else-next-line': ['SYNTAX', twice('{ if selected(x) do ^ x; else\n      do ^ 7; fi }')],
  'do-after-then-else': ['SYNTAX', twice('{ if selected(x) then ^ x; else do ^ 7; fi }')],
  'do-twice-after-else': ['SYNTAX', twice('{ if selected(x) do ^ x; else do do ^ 7; fi }')],
  'do-prefixed-do': ['SYNTAX', twice('{ do if selected(x) do ^ x; fi ^ 7; }')],
  'do-prefixed-do-break': ['SYNTAX', pass('do if i == 1 do break; fi await select<int> { default: -> 1; };')],
  'do-and-then': ['SYNTAX', twice('{ if selected(x) do then ^ x; fi ^ 7; }')],
  'do-value-if': ['SYNTAX', twice('if selected(x) do x else 7 fi')],
  'do-no-opener': ['SYNTAX', twice('{ if selected(x) ^ x; fi ^ 7; }')],
  'do-unproven-after': ['UNPROVEN', twice('{ if selected(x) do ^ x; fi ^ x; }')],
  'do-unproven-else': ['UNPROVEN', twice('{ if selected(x) do ^ x; else do ^ x; fi }')],
  'do-not-bool': ['TYPE', twice('{ if 1 do ^ 1; fi ^ 7; }')],
  'do-other-statement': ['UNSUPPORTED', pass('if i == 1 do a << 1; fi await select<int> { default: -> 1; };')],
});

// The last `;` before `else`, `fi` or `}` is optional, and `;` may follow `fi`.
for (const [name, body] of Object.entries({
  fi: '{ if selected(x) do ^ x fi; ^ 7; }',
  else: '{\n    if selected(x) do ^ x\n    else do ^ 7; fi\n  }',
  'else-fi': '{ if selected(x) do ^ x else ^ 7 fi }',
  'both-fi': '{ if selected(x) do ^ x; else do ^ 7; fi; }',
  return: '{ if selected(x) do return x fi; return 7 }',
  then: '{ if selected(x) then ^ x fi; ^ 7 }',
  prefixed: '{ do if selected(x) then ^ x fi; ^ 7; }',
  nested: '{ if !selected(x) do if selected(y) do ^ y fi; ^ 0 else ^ x fi; }',
  value: '{ if selected(x) do ^ if x > 0 then x else 0 fi else ^ 7 fi }',
})) value[`semicolon-${name}`] = [57, twice(body)];
for (const [name, exit] of Object.entries({fi: 'do break fi;', 'no-end': 'do break fi', brace: '{ break }', then: 'then break fi;'}))
  value[`semicolon-break-${name}`] = [3, loop(`  for i in 0..9 { if i == 3 ${exit} set total += await select<int> { default: -> 1; }; }\n`)];
Object.assign(reject, {
  'semicolon-twice-at-end': ['SYNTAX', twice('{ if selected(x) do ^ x fi; ^ 7;; }')],
  'semicolon-missing': ['SYNTAX', twice('{ if selected(x) do ^ x fi ^ 7 ^ 8; }')],
  'semicolon-twice': ['SYNTAX', twice('{ if selected(x) do ^ x;; fi ^ 7; }')],
  'semicolon-twice-after-fi': ['SYNTAX', twice('{ if selected(x) do ^ x fi;; ^ 7; }')],
  'semicolon-after-do': ['SYNTAX', twice('{ if selected(x) do; ^ x fi; ^ 7; }')],
  'semicolon-before-nothing': ['SYNTAX', twice('{ if selected(x) do ^ x fi; }')],
  'semicolon-loop-break': ['SYNTAX', loop('  loop { await select<int> { default: -> 1; }; break }\n')],
});

export const cases = {};
for (const [name, [result, source]] of Object.entries(value)) cases[name] = {source, expect: {result}};
for (const [name, source] of Object.entries(fault)) cases[name] = {source, expect: {fault: 'overflow'}};
for (const [name, [kind, source]] of Object.entries(reject)) cases['reject-' + name] = {source, expect: {reject: kind}};

// `node corpus.mjs` checks the JavaScript port against the hand-written
// expectations and corpus.txt. `node corpus.mjs --update` rewrites corpus.txt.
// A record is `=== NAME`, `--- EXPECTATION`, the source, `--- output`, the output.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const {lowerSelectArmsV1, SelectArmsError} = await import('./select-arms-v1.mjs');
  const file = new URL('corpus.txt', import.meta.url);
  let text = '';
  for (const [name, {source, expect}] of Object.entries(cases)) {
    assert(source.endsWith('\n'), `${name}: the record format needs a final newline`);
    let output, rejected = false;
    try { output = lowerSelectArmsV1(source); }
    catch (e) { if (!(e instanceof SelectArmsError)) throw e; output = e.message + '\n'; rejected = true; }
    assert.equal(rejected, 'reject' in expect, `${name}: ${output}`);
    if (rejected) assert(output.startsWith(`E_SELECT_ARMS_${expect.reject}: `), `${name}: ${output}`);
    const [[kind, detail]] = Object.entries(expect);
    text += `=== ${name}\n--- ${kind} ${detail}\n${source}--- output\n${output}`;
  }
  if (process.argv[2] === '--update') writeFileSync(file, text);
  assert.equal(readFileSync(file, 'utf8'), text, 'corpus.txt is stale, run node corpus.mjs --update');
  console.log(`select arms corpus: ${Object.keys(cases).length} cases match`);
}
