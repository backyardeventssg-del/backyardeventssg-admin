(function(root){
  const labels=["Half table","Full table","Empty space"];
  function group(booths){
    const groups=[];
    (booths||[]).forEach(function(b){
      const known=labels.includes(b.option),simple=labels.includes(b.name);
      let name=known&&b.group?b.group:simple?"Standard":b.name;
      const option=known?b.option:simple?b.name:"Full table";
      let g=groups.find(function(x){return x.name===name});
      if(g&&g.options[option]){
        const base=b.name;name=base;let n=2;
        while(groups.some(function(x){return x.name===name}))name=base+" ("+(n++)+")";
        g=null;
      }
      if(!g){g={name:name,options:{}};groups.push(g)}
      g.options[option]=b;
    });
    return groups;
  }
  function priced(b){return !!b&&(Number(b.weekend)>0||Number(b.week)>0)}
  function flatten(groups){
    const result=[],seen=new Set();
    groups.forEach(function(g){
      const name=String(g.name||"").trim();
      if(!name||name.length>60)throw Error("Enter a booth type name of up to 60 characters.");
      if(seen.has(name.toLowerCase()))throw Error("Each booth type needs a different name.");
      seen.add(name.toLowerCase());
      const offered=labels.filter(function(option){return priced(g.options[option])});
      if(!offered.length)throw Error("Add a price for at least one table option in "+name+".");
      offered.forEach(function(option){
        const b=g.options[option];
        const savedName=b.name&&g.originalName===name?b.name:name+" - "+option;
        if(savedName.length>60)throw Error("Shorten the booth type name so it fits with the table option.");
        result.push({...b,name:savedName,group:name,option:option});
      });
    });
    return result;
  }
  root.BoothOptions={labels:labels,group:group,priced:priced,flatten:flatten};
})(globalThis);
