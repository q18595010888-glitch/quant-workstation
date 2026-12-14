"""Check that changing outcomes inside the first test fold cannot change its decisions."""
import study230 as s
from tempfile import TemporaryDirectory
from pathlib import Path
import json
if __name__=='__main__':
 ref=s.load('study230')[0]
 first=ref['folds'][0]
 start=first['start']
 original=s.load
 def shock(n):
  data=original(n)
  if n=='panel200':
   for row in data['BTC']:
    if row['date']>=start:
     row['p']*=1.8
     row['c']*=0.5
     row['rate']+=0.01
  return data
 with TemporaryDirectory(dir=s.repo/'release') as d:
  s.out=Path(d)
  s.load=shock
  after=s.crypto()['folds'][0]
  assert first['allocation']==after['allocation']
  assert first['model']['validation']==after['model']['validation']
  assert [(v['train'],v['valid'],v['sign']) for v in first['ic']]==[(v['train'],v['valid'],v['sign']) for v in after['ic']]
  assert after['avg']!=first['avg']
  print('first-fold future perturbation passed')
