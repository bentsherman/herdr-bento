#!/usr/bin/env python3
"""check.py <labelled diff> <walkthrough.json>: right shape, and every hunk in exactly one step."""
import collections, json, re, sys

def main(diff, path):
    want = re.findall(r'^\[(h\d+)\]', open(diff, encoding='utf-8').read(), flags=re.M)
    try:
        d = json.load(open(path, encoding='utf-8'))
    except (OSError, ValueError) as e:
        return [f'invalid JSON: {e}']
    text = lambda v: isinstance(v, str) and v.strip()
    if not isinstance(d, dict) or set(d) != {'summary', 'steps'}:
        return ['top level must be exactly {summary, steps}']
    if not isinstance(d['steps'], list) or not d['steps']:
        return ['steps must be a non-empty list']
    errors = [] if text(d['summary']) else ['summary must be text']
    seen = collections.Counter()
    for i, s in enumerate(d['steps'], 1):
        if not isinstance(s, dict) or set(s) != {'title', 'summary', 'hunks'}:
            errors.append(f'step {i} must be exactly {{title, summary, hunks}}')
            continue
        if not text(s['title']) or not text(s['summary']):
            errors.append(f'step {i}: title and summary must be text')
        if not isinstance(s['hunks'], list) or not s['hunks'] or not all(isinstance(h, str) for h in s['hunks']):
            errors.append(f'step {i}: hunks must be a non-empty list of labels')
            continue
        seen.update(s['hunks'])
    known = set(want)
    for name, bad in (('missing', [h for h in want if h not in seen]), ('repeated', [h for h in seen if seen[h] > 1]),
                      ('unknown', [h for h in seen if h not in known])):
        if bad:
            errors.append(f'{name} hunks: ' + ' '.join(bad))
    return errors

errors = main(*sys.argv[1:3])
if errors:
    sys.exit('\n'.join(errors))
print('OK')
