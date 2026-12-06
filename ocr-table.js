(function(root,factory){
  const api=factory();
  if(typeof module==="object"&&module.exports)module.exports=api;
  if(root)root.DeliveryOcr=api;
})(typeof globalThis==="object"?globalThis:this,function(){
  const FIELDS=["nom","prenom","adresse","cp","ville","tel"];
  const ALIASES={
    nom:["nom","nomfamille","nomdefamille","nompatronymique","nomcomplet","nombeneficiaire","nomdubeneficiaire","nomdenaissance"],
    prenom:["prenom","prenombeneficiaire","prenomdubeneficiaire","prenomusuel"],
    adresse:["adresse","adress","addresse","adressedelivraison","adressebeneficiaire","domicile"],
    cp:["cp","cpcodepostal","codepostal","codepost","codepostale","postalcode","postcode","postal"],
    ville:["ville","vile","commune","localite","city"],
    tel:["tel","telgsm","telephone","telephonegsm","telephonetel","telphone","telephoneportable","telportable","gsm","gsmtelephone","portable","mobile","phone","numerodetelephone"]
  };
  const TITLE_WORDS=/\b(?:lot|tourn[ée]e|distribution|livraison|secteur|page)\b/i;

  function normalizeHeader(value){
    return String(value||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
      .replace(/0/g,"o").replace(/1/g,"l").replace(/rn/g,"m").replace(/[^a-z0-9]/g,"");
  }
  function oneEditApart(a,b){
    if(Math.abs(a.length-b.length)>1)return false;
    let i=0,j=0,d=0;
    while(i<a.length&&j<b.length){
      if(a[i]===b[j]){i++;j++;continue}
      if(++d>1)return false;
      if(a.length>b.length)i++;
      else if(b.length>a.length)j++;
      else{i++;j++}
    }
    return d+(i<a.length||j<b.length?1:0)<=1;
  }
  function headerField(value){
    const word=normalizeHeader(value);
    if(!word)return null;
    for(const field of FIELDS){
      if(ALIASES[field].includes(word))return {field,score:1};
    }
    for(const field of FIELDS){
      if(ALIASES[field].some(alias=>alias.length>=4&&oneEditApart(word,alias)))return {field,score:.82};
    }
    return null;
  }
  function bboxOf(value){
    const b=value&&value.bbox;
    if(!b)return null;
    const {x0,y0,x1,y1}=b;
    if(![x0,y0,x1,y1].every(Number.isFinite)||x1<=x0||y1<=y0)return null;
    return {x0,y0,x1,y1};
  }
  function normalizeWord(value){
    const text=String(value&&value.text||"").trim(),bbox=bboxOf(value);
    return text&&bbox?{text,bbox}:null;
  }
  function lineFromWords(values){
    const words=values.map(normalizeWord).filter(Boolean).sort((a,b)=>a.bbox.x0-b.bbox.x0);
    if(!words.length)return null;
    return {
      words,
      y0:Math.min(...words.map(w=>w.bbox.y0)),
      y1:Math.max(...words.map(w=>w.bbox.y1)),
      cy:words.reduce((n,w)=>n+(w.bbox.y0+w.bbox.y1)/2,0)/words.length
    };
  }
  function groupWords(values){
    const words=values.map(normalizeWord).filter(Boolean).sort((a,b)=>a.bbox.y0-b.bbox.y0||a.bbox.x0-b.bbox.x0);
    const groups=[];
    words.forEach(word=>{
      const height=word.bbox.y1-word.bbox.y0;
      const group=groups.find(g=>{
        const overlap=Math.max(0,Math.min(g.y1,word.bbox.y1)-Math.max(g.y0,word.bbox.y0));
        return overlap/Math.min(g.y1-g.y0,height)>=.4;
      });
      if(group){group.words.push(word);group.y0=Math.min(group.y0,word.bbox.y0);group.y1=Math.max(group.y1,word.bbox.y1)}
      else groups.push({words:[word],y0:word.bbox.y0,y1:word.bbox.y1});
    });
    return groups.map(g=>lineFromWords(g.words)).filter(Boolean).sort((a,b)=>a.cy-b.cy);
  }
  function linesFromBlocks(blocks){
    const lines=[];
    (blocks||[]).forEach(block=>(block.paragraphs||[]).forEach(paragraph=>(paragraph.lines||[]).forEach(line=>{
      if(Array.isArray(line.words)&&line.words.length)lines.push(line.words);
    })));
    return lines;
  }
  function pageLines(data){
    if(!data)return [];
    let source=[];
    if(Array.isArray(data.lines))source=data.lines.filter(line=>Array.isArray(line.words)&&line.words.length).map(line=>line.words);
    if(!source.length)source=linesFromBlocks(data.blocks);
    if(source.length)return groupWords(source.flat());
    return groupWords(data.words||[]);
  }
  function median(values){
    if(!values.length)return 0;
    const sorted=values.slice().sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
    return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
  }
  function headerCells(line){
    const height=median(line.words.map(w=>w.bbox.y1-w.bbox.y0));
    const gapLimit=Math.max(5,height*1.15),cells=[];
    line.words.forEach(word=>{
      const cell=cells[cells.length-1],gap=cell?word.bbox.x0-cell.x1:Infinity;
      if(!cell||gap>gapLimit)cells.push({words:[word],x0:word.bbox.x0,x1:word.bbox.x1});
      else{cell.words.push(word);cell.x1=word.bbox.x1}
    });
    return cells.map(cell=>{
      const text=cell.words.map(w=>w.text).join(" ");
      return {...cell,text,center:(cell.x0+cell.x1)/2,...(headerField(text)||{})};
    });
  }
  function inspectHeader(line){
    const cells=headerCells(line),recognized=cells.filter(c=>c.field),scores=recognized.map(c=>c.score);
    const fields=new Set(recognized.map(c=>c.field));
    const duplicates=fields.size!==recognized.length;
    const confidence=scores.length?scores.reduce((a,b)=>a+b,0)/scores.length:0;
    const valid=!duplicates&&fields.size>=3&&(fields.has("nom")||fields.has("prenom"))&&confidence>=.78;
    return {cells,recognized,confidence,valid};
  }
  function makeLayout(header){
    const ordered=header.cells.slice().sort((a,b)=>a.center-b.center);
    if(ordered.some((cell,i)=>i&&cell.center-ordered[i-1].center<2))return null;
    const columns=ordered.map((cell,i)=>({
      field:cell.field||null,
      left:i?(ordered[i-1].center+cell.center)/2:-Infinity,
      right:i<ordered.length-1?(cell.center+ordered[i+1].center)/2:Infinity
    }));
    return {columns};
  }
  function findHeader(lines){
    let partial=0;
    for(let i=0;i<lines.length;i++){
      const inspected=inspectHeader(lines[i]);
      partial=Math.max(partial,inspected.recognized.length);
      if(inspected.valid){
        const layout=makeLayout(inspected);
        if(layout)return {index:i,layout,partial};
      }
    }
    return {index:-1,layout:null,partial};
  }
  function noiseWord(value){
    const text=String(value||"").trim();
    return !text||/^[\[\](){}|\/\\_.,:;·•\-–—]+$/.test(text)||/^(?:☐|☑|☒|□|▢|✓|✔|√|×|x)$/i.test(text);
  }
  function contactFromLine(line,layout){
    const values=Object.fromEntries(FIELDS.map(field=>[field,[]]));
    line.words.forEach(word=>{
      if(noiseWord(word.text))return;
      const x=(word.bbox.x0+word.bbox.x1)/2;
      const column=layout.columns.find(c=>x>=c.left&&x<c.right);
      if(column&&column.field)values[column.field].push(word.text);
    });
    const row=Object.fromEntries(FIELDS.map(field=>[field,values[field].join(" ").replace(/\s+/g," ").trim()]));
    const name=`${row.nom} ${row.prenom}`.trim();
    const anchor=row.adresse||row.tel||(row.cp&&row.ville);
    if(!name||!anchor||TITLE_WORDS.test(name))return null;
    return row;
  }
  function extractContacts(pages){
    let partial=0,headers=0,positionedLines=0,pagesWithoutHeader=0;
    const contacts=[];
    (pages||[]).forEach(data=>{
      const lines=pageLines(data);
      positionedLines+=lines.length;
      const found=findHeader(lines);
      partial=Math.max(partial,found.partial);
      if(!found.layout){if(lines.length)pagesWithoutHeader++;return}
      let layout=found.layout;
      headers++;
      const start=found.index+1;
      for(let i=start;i<lines.length;i++){
        const inspected=inspectHeader(lines[i]);
        partial=Math.max(partial,inspected.recognized.length);
        if(inspected.recognized.length>=2){
          if(inspected.valid){layout=makeLayout(inspected)||layout;headers++}
          continue;
        }
        const row=contactFromLine(lines[i],layout);
        if(row)contacts.push(row);
      }
    });
    if(!positionedLines)return {contacts:[],message:"L’OCR n’a pas fourni de mots avec coordonnées. Aucun contact n’a été deviné; saisissez les champs manuellement."};
    if(!headers){
      const detail=partial?`Seulement ${partial} en-tête(s) de colonne reconnu(s).`:"En-têtes de colonnes non reconnus.";
      return {contacts:[],message:`${detail} Il faut au moins trois colonnes identifiables, dont Nom ou Prénom. Aucun contact n’a été deviné; corrigez la photo ou saisissez les champs manuellement.`};
    }
    const skipped=pagesWithoutHeader?` ${pagesWithoutHeader} page(s) sans en-têtes identifiables ont été ignorées.`:"";
    if(!contacts.length)return {contacts:[],message:`Les colonnes sont reconnues, mais aucune ligne de bénéficiaire identifiable n’a été trouvée.${skipped} Aucun contact n’a été créé; saisissez les champs manuellement.`};
    return {contacts,message:`${contacts.length} ligne(s) de bénéficiaire repérée(s) dans le tableau.${skipped} Vérifiez et corrigez chaque champ avant import.`};
  }
  return {extractContacts};
});
