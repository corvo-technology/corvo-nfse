import json,sys,urllib.request,gzip,collections
K='4d8a716c-37a4-4379-9e3a-2651375d2d82'; H='https://wabi-brazil-south-b-primary-api.analysis.windows.net'
def q(entity,cols,where=None,n=30000):
    sel=[{"Column":{"Expression":{"SourceRef":{"Source":"f"}},"Property":c},"Name":c} for c in cols]
    body={"version":"1.0.0","queries":[{"Query":{"Commands":[{"SemanticQueryDataShapeCommand":{"Query":{"Version":2,"From":[{"Name":"f","Entity":entity,"Type":0}],"Select":sel},"Binding":{"Primary":{"Groupings":[{"Projections":list(range(len(cols)))}]},"DataReduction":{"DataVolume":6,"Primary":{"Window":{"Count":n}}},"Version":1}}}]},"QueryId":"","ApplicationContext":{"DatasetId":"44f48639-d352-47cf-b5b2-74745a01c92a","Sources":[{"ReportId":"d86dc062-28c8-452c-80f2-3da8cb616f22"}]}}],"cancelQueries":[],"modelId":7121215}
    r=urllib.request.Request(H+'/public/reports/querydata?synchronous=true',json.dumps(body).encode(),{'Content-Type':'application/json','X-PowerBI-ResourceKey':K})
    d=json.load(urllib.request.urlopen(r,timeout=90)); res=d['results'][0]['result']['data']
    if 'dsr' not in res or 'DS' not in res['dsr']: print('ERRO',json.dumps(res)[:600]); return []
    ds=res['dsr']['DS'][0]; dic=ds.get('ValueDicts',{}); rows=[]; prev=[None]*len(cols); S=None
    print('completo',ds.get('IC'),'RT',ds.get('RT'))
    for r in ds['PH'][0]['DM0']:
        S=r.get('S',S); R=r.get('R',0); N=r.get('Ø',0); C=iter(r.get('C',[])); row=[]
        if 'C' not in r: rows.append([r.get(k) for k in r if k[0]=='G'] or [r]); continue
        for i in range(len(cols)):
            if R>>i&1: row.append(prev[i])
            elif N>>i&1: row.append(None)
            else:
                v=next(C); dn=S[i].get('DN'); row.append(dic[dn][v] if dn and isinstance(v,int) else v)
        prev=row; rows.append(row)
    return rows
print(q('Atualizacao',['DataHora']))
rows=q('AcompanhamentoNFSe',['UF','NomeMunicipio','AderenteAmbienteNacional','AderenteEmissorNacional','StatusPersonalizado'])
json.dump(rows,open(sys.argv[1],'w'),ensure_ascii=False); print(len(rows),rows[:3])
print(collections.Counter(tuple(r[2:]) for r in rows))
