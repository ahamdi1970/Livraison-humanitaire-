const test=require("node:test");
const assert=require("node:assert/strict");
const {extractContacts}=require("../ocr-table.js");

function word(text,x,y,width=Math.max(12,String(text).length*6)){
  return {text,confidence:92,bbox:{x0:x-width/2,y0:y,x1:x+width/2,y1:y+12}};
}
function line(items,y=100){
  return {words:items.map(item=>word(item[0],item[1],y,item[2]))};
}
function page(...lines){return {lines}}

const standardHeader=line([
  ["Statut",40],["Prénom",150],["Nom",275],["Adresse",430],
  ["CP",595],["Ville",690],["Téléphone",825]
],40);
function standardRow(first,last,address,cp,city,tel,y){
  return line([
    ["☑",40], [first,150], [last,275],
    [address.split(" ")[0],375], ...address.split(" ").slice(1).map((part,i)=>[part,405+i*25]),
    [cp,595], [city,690], [tel,825]
  ],y);
}

test("uses header coordinates, ignores title and status column",()=>{
  const result=extractContacts([page(
    line([["Lot",100],["10.3",180],["Distribution",300]],10),
    standardHeader,
    standardRow("Aline","Fictif","9 rue Démo","99999","Exempleville","0600000001",80),
    standardRow("Basile","Exemple","4 avenue Imaginaire","00000","VilleFictive","0600000002",120)
  )]);

  assert.equal(result.contacts.length,2);
  assert.deepEqual(result.contacts[0],{
    nom:"Fictif",prenom:"Aline",adresse:"9 rue Démo",cp:"99999",
    ville:"Exempleville",tel:"0600000001"
  });
  assert.equal(result.contacts[1].adresse,"4 avenue Imaginaire");
  assert.equal(result.contacts[1].nom,"Exemple");
});

test("maps fields when columns are reordered and a header has multiple words",()=>{
  const header=line([
    ["Téléphone",100],["Code",260,25],["postal",292,36],["Nom",430],
    ["Adresse",590],["Prénom",760],["Ville",920],["Présence",1060]
  ],40);
  const beneficiary=line([
    ["0600000003",100],["99998",260],["Martin",430],
    ["2",535],["rue",565],["Fictive",600],["Aline",760],
    ["Testville",920],["Présent",1060]
  ],80);
  const result=extractContacts([page(header,beneficiary)]);

  assert.equal(result.contacts.length,1);
  assert.deepEqual(result.contacts[0],{
    nom:"Martin",prenom:"Aline",adresse:"2 rue Fictive",cp:"99998",
    ville:"Testville",tel:"0600000003"
  });
});

test("accepts reasonable OCR errors in French column labels",()=>{
  const header=line([
    ["N0m",100],["Prénorn",250],["Adress",410],["Code",570,25],
    ["postai",602,36],["Vile",760],["Téléph0ne",920]
  ],40);
  const beneficiary=line([
    ["Fictif",100],["Aline",250],["5",345],["rue",375],["Exemple",420],
    ["99997",570],["Testville",760],["0600000004",920]
  ],80);
  const result=extractContacts([page(header,beneficiary)]);

  assert.equal(result.contacts.length,1);
  assert.equal(result.contacts[0].nom,"Fictif");
  assert.equal(result.contacts[0].prenom,"Aline");
  assert.equal(result.contacts[0].adresse,"5 rue Exemple");
  assert.equal(result.contacts[0].cp,"99997");
  assert.equal(result.contacts[0].ville,"Testville");
  assert.equal(result.contacts[0].tel,"0600000004");
});

test("leaves missing columns empty and skips non-beneficiary rows",()=>{
  const header=line([["Nom",100],["Adresse",380],["Téléphone",700],["Statut",850]],40);
  const beneficiary=line([["Aline",100],["Demo",170],["8",330],["rue",370],["Fictive",420]],80);
  const title=line([["Lot",100],["de",150],["distribution",220]],120);
  const result=extractContacts([page(header,beneficiary,title)]);

  assert.equal(result.contacts.length,1);
  assert.equal(result.contacts[0].nom,"Aline Demo");
  assert.equal(result.contacts[0].prenom,"");
  assert.equal(result.contacts[0].cp,"");
  assert.equal(result.contacts[0].ville,"");
  assert.equal(result.contacts[0].tel,"");
});

test("refuses to infer fields when too few headers are recognized",()=>{
  const header=line([["Nom",100],["Ville",500]],40);
  const apparentRow=line([["Lot",100],["Testville",500]],80);
  const result=extractContacts([page(header,apparentRow)]);

  assert.deepEqual(result.contacts,[]);
  assert.match(result.message,/Aucun contact n’a été deviné/);
});

test("uses repeated headers across PDF pages",()=>{
  const first=standardRow("Aline","Fictif","9 rue Démo","99999","Exempleville","0600000001",80);
  const second=standardRow("Basile","Exemple","4 avenue Imaginaire","00000","VilleFictive","0600000002",80);
  const result=extractContacts([
    page(standardHeader,first),
    page(standardHeader,second)
  ]);

  assert.deepEqual(result.contacts.map(c=>c.nom),["Fictif","Exemple"]);
});

test("reads positioned words from Tesseract block output",()=>{
  const result=extractContacts([{
    blocks:[{paragraphs:[{lines:[standardHeader,standardRow("Aline","Fictif","9 rue Démo","99999","Exempleville","0600000001",80)]}]}]
  }]);

  assert.equal(result.contacts.length,1);
  assert.equal(result.contacts[0].adresse,"9 rue Démo");
});

test("groups positioned Tesseract words into lines when line data is absent",()=>{
  const result=extractContacts([{
    words:[...standardHeader.words,...standardRow("Aline","Fictif","9 rue Démo","99999","Exempleville","0600000001",80).words]
  }]);

  assert.equal(result.contacts.length,1);
  assert.equal(result.contacts[0].ville,"Exempleville");
});

test("joins same-height words split across Tesseract lines or blocks",()=>{
  const row=standardRow("Aline","Fictif","9 rue Démo","99999","Exempleville","0600000001",80);
  const result=extractContacts([{
    lines:[standardHeader,...row.words.map(w=>({words:[w]}))]
  }]);

  assert.equal(result.contacts.length,1);
  assert.equal(result.contacts[0].nom,"Fictif");
  assert.equal(result.contacts[0].adresse,"9 rue Démo");
});

test("refuses OCR text that has no positioned words",()=>{
  const result=extractContacts([{text:"Nom Adresse Téléphone"}]);

  assert.deepEqual(result.contacts,[]);
  assert.match(result.message,/mots avec coordonnées/);
});
