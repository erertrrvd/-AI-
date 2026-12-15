// DIMO NEXUS V4: station geometry, local units, material IDs unchanged.
export function buildStationMesh(kind = 0) {
  const v=[], T=Math.PI*2;
  const add=(a,b,c,n,m,g=0)=>{for(const p of [a,b,c])v.push(...p,...n,m,g);};
  const quad=(a,b,c,d,n,m,g=0)=>{add(a,b,c,n,m,g);add(a,c,d,n,m,g);};
  const box=(x,y,z,X,Y,Z,m,g=0)=>{
    const p=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,c])=>[x+a*X/2,y+b*Y/2,z+c*Z/2]);
    for(const [i,j,k,l,n] of [[0,3,2,1,[0,0,-1]],[4,5,6,7,[0,0,1]],[0,4,7,3,[-1,0,0]],[1,2,6,5,[1,0,0]],[0,1,5,4,[0,-1,0]],[3,7,6,2,[0,1,0]]])quad(p[i],p[j],p[k],p[l],n,m,g);
  };
  const norm=p=>{const l=Math.hypot(...p)||1;return p.map(x=>x/l);};
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const rod=(a,b,r,m,g=0,segments=12)=>{const u=norm(b.map((x,i)=>x-a[i])),r1=norm(cross(u,Math.abs(u[1])>.9?[1,0,0]:[0,1,0])),r2=cross(u,r1);
    for(let i=0;i<segments;i++){let t=T*i/segments,s=T*(i+1)/segments;const radial=k=>r1.map((x,j)=>x*Math.cos(k)+r2[j]*Math.sin(k)),p=(c,k)=>c.map((x,j)=>x+r*radial(k)[j]);for(const [pt,n] of [[p(a,t),radial(t)],[p(b,t),radial(t)],[p(b,s),radial(s)],[p(a,t),radial(t)],[p(b,s),radial(s)],[p(a,s),radial(s)]])v.push(...pt,...n,m,g);add(a,p(a,t),p(a,s),u.map(x=>-x),m,g);add(b,p(b,s),p(b,t),u,m,g);}
  };
  // Shared engineering kit: all models have real geometry, not image cards.
  const pipe=(a,b,r=.018,m=1)=>rod(a,b,r,m,0,12);
  const hull=(x,y,z,l,r)=>{
    rod([x-l/2,y,z],[x+l/2,y,z],r,0,0,48);
    for(const d of [-.43,-.27,.27,.43])rod([x+l*d-.012,y,z],[x+l*d+.012,y,z],r*1.035,1,0,32);
    for(let j=0;j<12;j++){const a=j*T/12;box(x,y+Math.cos(a)*r*.997,z+Math.sin(a)*r*.997,.075,.032,.032,3);}
    for(let j=0;j<6;j++){const a=j*T/6;pipe([x-l*.39,y+Math.cos(a)*r*1.05,z+Math.sin(a)*r*1.05],[x+l*.39,y+Math.cos(a)*r*1.05,z+Math.sin(a)*r*1.05],.008);}
  };
  const truss=(x0,x1,y=0,z=0,w=.14)=>{
    for(const dy of [-w,w])for(const dz of [-w,w])pipe([x0,y+dy,z+dz],[x1,y+dy,z+dz],.018);
    for(let x=x0;x<x1-.005;x+=.20){let nx=Math.min(x1,x+.20);for(const t of [-1,1]){pipe([x,y+t*w,z-w],[x,y+t*w,z+w],.011);pipe([x,y-w,z+t*w],[x,y+w,z+t*w],.011);pipe([x,y+t*w,z-w],[nx,y+t*w,z+w],.012);pipe([x,y-w,z+t*w],[nx,y+w,z+t*w],.012);}}
  };
  const wing=(x,y,z,w,l)=>{
    box(x,y,z,w,.018,l,2);for(const t of [-1,1]){box(x+t*w*.5,y+.004,z,.013,.027,l+.015,1);box(x,y+.004,z+t*l*.5,w,.027,.014,1);}
    for(let k=1;k<14;k++)box(x,y+.013,z-l/2+k*l/14,w,.005,.007,1);
    for(let k=1;k<5;k++)box(x-w/2+k*w/5,y+.013,z,.006,.005,l,1);
    pipe([x,y-.04,z-l*.5],[x,y-.04,z+l*.5],.014);
  };
  const radiator=(x,y,z,w,l)=>{box(x,y,z,w,l,.025,5);for(let k=0;k<12;k++)box(x,y-l*.46+k*l*.084,z+.016,w,.008,.006,1);for(const t of [-1,1])pipe([x+t*w*.48,y-l*.5,z],[x+t*w*.48,y+l*.5,z],.012);};
  const dish=(x,y,z,r)=>{pipe([x,y-.18,z],[x,y+.06,z],.018);for(let i=0;i<48;i++){const a=i*T/48,b=(i+1)*T/48;for(let k=0;k<5;k++){const q=k/5,h=(k+1)/5;const p=(f,t)=>[x+r*f*Math.cos(t),y+.19*f*f,z+r*f*Math.sin(t)];quad(p(q,a),p(h,a),p(h,b),p(q,b),norm([-.38*Math.cos(a),1,-.38*Math.sin(a)]),0);}}pipe([x,y,z],[x,y+.24,z],.011);box(x,y+.25,z,.045,.045,.045,4);};
  const ring=(x,r,w,g)=>{for(let i=0;i<96;i++){const a=i*T/96,b=(i+1)*T/96,p=(rad,ang,dx)=>[x+dx,rad*Math.cos(ang),rad*Math.sin(ang)],n=[0,Math.cos((a+b)/2),Math.sin((a+b)/2)];quad(p(r+.065,a,-w),p(r+.065,a,w),p(r+.065,b,w),p(r+.065,b,-w),n,i%8===0?3:0,g);quad(p(r-.065,a,-w),p(r-.065,b,-w),p(r-.065,b,w),p(r-.065,a,w),n.map(x=>-x),1,g);for(const s of [-1,1])quad(p(r-.065,a,s*w),p(r+.065,a,s*w),p(r+.065,b,s*w),p(r-.065,b,s*w),[s,0,0],0,g);if(i%8===0){rod([x,0,0],p(r,a,0),.025,1,g,12);rod(p(r,a,-w),p(r,a,w),.021,6,g,12);}}};
  const dock=(x,y,z,r=.24)=>{rod([x-.10,y,z],[x+.10,y,z],r,1,0,48);rod([x-.11,y,z],[x+.11,y,z],r*.77,7,0,48);for(let k=0;k<12;k++){let a=k*T/12;box(x+.12,y+r*.89*Math.cos(a),z+r*.89*Math.sin(a),.025,.034,.034,4);}};
  const greeble=(x,y,z,sgn=1)=>{for(let k=0;k<8;k++){const q=x-.28+k*.08;box(q,y,z,.055,.05,.13,1);box(q,y+.033*sgn,z,.041,.016,.10,k%3===0?6:0);}};
  if(kind===1){ // heavy logistics dockyard: open gantries and symmetric cargo pods
    truss(-2.02,2.02,0,0,.19);hull(0,0,0,1.2,.32);dock(2.06,0,0,.34);dock(-2.06,0,0,.30);
    for(const z of [-.66,.66]){truss(-1.72,1.72,0,z,.13);for(const x of [-1.20,-.40,.40,1.20]){box(x,0,z,.55,.42,.38,0);box(x,.23,z,.48,.04,.31,6);greeble(x,-.25,z,-1);
      // Cargo modules: offset armour panels, lifting rails, inspection lights and vent fins.
      for(const sx of [-1,1]){box(x+sx*.244,0,z,.025,.38,.34,1);for(const zz of [-.125,.125])box(x+sx*.265,.12,z+zz,.022,.036,.037,4);}
      for(const sy of [-1,1])for(let k=0;k<5;k++){box(x-.19+k*.094,sy*.218,z+.138,.063,.018,.035,1);box(x-.19+k*.094,sy*.218,z-.138,.063,.018,.035,0);}
      for(const sz of [-1,1]){for(let k=0;k<5;k++)box(x-.18+k*.087,.03,z+sz*.198,.044,.27,.016,1);pipe([x-.24,.18,z+sz*.22],[x+.24,.18,z+sz*.22],.014);}
      }for(const x of [-1.7,1.7]){pipe([x,0,0],[x,0,z],.07);pipe([x,.17,0],[x,.17,z],.025);}for(const x of [-1.25,1.25]){wing(x,.29,z*2.03,.46,.87);radiator(x,-.37,z,.36,.42);}}
    for(const s of [-1,1]){hull(.2,s*.42,0,.68,.18);dock(.68,s*.42,0,.15);}dish(.0,.64,0,.27);greeble(0,.34,0);
  }else if(kind===2){ // scientific observatory: central telescope and extended arrays
    truss(-1.96,1.96,0,0,.12);hull(-.35,0,0,1.04,.25);dock(-1.20,0,0,.20);rod([.34,0,0],[1.33,0,0],.36,0,0,64);rod([1.28,0,0],[1.48,0,0],.40,1,0,64);rod([1.47,0,0],[1.49,0,0],.32,7,0,64);for(let k=0;k<16;k++){let a=k*T/16;pipe([.42,.37*Math.cos(a),.37*Math.sin(a)],[1.28,.37*Math.cos(a),.37*Math.sin(a)],.014);}
    for(const s of [-1,1]){for(const x of [-1.38,-.78,.30]){pipe([x,0,0],[x,0,s*1.82],.027);wing(x,0,s*1.04,.47,1.48);}radiator(-.45,s*.51,0,.55,.52);}dish(-.6,.64,0,.30);dish(.16,.48,.37,.16);greeble(-.30,.25,0);
    for(let k=0;k<8;k++){const a=k*T/8,y=Math.cos(a),z=Math.sin(a);pipe([.55,y*.40,z*.40],[1.33,y*.41,z*.41],.012,1);rod([.74,y*.40,z*.40],[.91,y*.40,z*.40],.036,6,0,16);box(.97,y*.41,z*.41,.13,.031,.031,4);}
    for(const z of [-.38,.38]){hull(-.48,0,z,.42,.11);pipe([-.48,0,0],[-.48,0,z],.037);}
    
  }else if(kind===3){ // rotating orbital city: large double torus and docking hub
    truss(-1.82,1.82,0,0,.13);hull(0,0,0,1.25,.24);dock(1.83,0,0,.26);dock(-1.83,0,0,.26);ring(-.53,1.28,.12,1);ring(.54,1.05,.10,-1);
    // Service pods distributed around the rotating city rims, with reinforced cables.
    for(const [x,r,g] of [[-.53,1.28,1],[.54,1.05,-1]])for(let k=0;k<16;k++){const a=k*T/16,y=Math.cos(a),z=Math.sin(a),p=(rad,xx)=>[xx,y*rad,z*rad];rod(p(r-.22,x),p(r+.14,x),.040,1,g,16);rod(p(r-.02,x-.19),p(r-.02,x+.19),.064,0,g,20);rod(p(r+.074,x-.13),p(r+.074,x+.13),.025,6,g,14);if(k%2===0)rod(p(r*.37,x-.08),p(r-.15,x+.08),.016,1,g,12);}
    for(const s of [-1,1]){for(const x of [-1.55,1.55]){pipe([x,0,0],[x,0,s*1.66],.03);wing(x,0,s*1.09,.41,1.05);}radiator(.08,s*.48,0,.43,.38);}dish(0,.62,0,.22);greeble(0,.24,0);
  }else{
  // Open truss, pressurised modules, segmented pressure vessel seams and docking collars.
  for(const y of [-.105,.105])for(const z of [-.105,.105])rod([-1.95,y,z],[1.95,y,z],.023,1);
  for(let x=-1.95;x<1.94;x+=.26){const n=Math.min(1.95,x+.26);for(const s of [-1,1]){rod([x,s*.105,-.105],[x,s*.105,.105],.016,1);rod([x,-.105,s*.105],[x,.105,s*.105],.016,1);rod([x,s*.105,-.105],[n,s*.105,.105],.013,1);rod([x,-.105,s*.105],[n,.105,s*.105],.013,1);}}
  for(const [x,l,r] of [[0,.82,.24],[-.78,.52,.19],[.78,.52,.19]]){rod([x-l/2,0,0],[x+l/2,0,0],r,0,0,40);for(const edge of [-1,1])rod([x+edge*l*.43-.023,0,0],[x+edge*l*.43+.023,0,0],r*1.04,1,0,32);for(let j=0;j<8;j++){let a=j*T/8;box(x,r*Math.cos(a),r*Math.sin(a),.08,.028,.028,3);}}
  for(const s of [-1,1]){rod([s*1.03,0,0],[s*1.28,0,0],.11,0,0,32);rod([s*1.24,0,0],[s*1.29,0,0],.145,1,0,32);}
  // Solar wings have separate frames, physical cells, hinge motors and central spars.
  for(const x of [-1.70,-1.28,1.28,1.70])for(const s of [-1,1]){rod([x,0,0],[x,0,s*.27],.035,1);rod([x,0,s*.26],[x,0,s*1.79],.018,1);const z=s*1.02;box(x,0,z,.31,.023,1.48,2);for(const e of [-1,1])box(x+e*.15,.003,z,.014,.034,1.50,1);for(let j=0;j<=12;j++)box(x,.016,s*(.29+j*.121),.30,.006,.008,1);}
  // Keep the original counter-rotating habitation rings; more modules and braces.
  for(const [x,r,g] of [[-.43,.91,1],[.43,.72,-1]]){for(let i=0;i<72;i++){const a=i*T/72,b=(i+1)*T/72;const p=(q,k,dx)=>[x+dx,q*Math.cos(k),q*Math.sin(k)];for(const s of [-1,1])quad(p(r-.045,a,s*.06),p(r+.045,a,s*.06),p(r+.045,b,s*.06),p(r-.045,b,s*.06),[s,0,0],0,g);quad(p(r+.045,a,-.06),p(r+.045,a,.06),p(r+.045,b,.06),p(r+.045,b,-.06),[0,Math.cos((a+b)/2),Math.sin((a+b)/2)],i%9===0?3:0,g);quad(p(r-.045,a,-.06),p(r-.045,b,-.06),p(r-.045,b,.06),p(r-.045,a,.06),[0,-Math.cos((a+b)/2),-Math.sin((a+b)/2)],1,g);}
    for(let j=0;j<8;j++){const a=j*T/8;rod([x,0,0],[x,r*Math.cos(a),r*Math.sin(a)],.024,1,g);}}
  // V5 command station: twin instrument booms, reaction-control pods, reinforced collars.
  for(const x of [-1.10,1.10]){dock(x*1.19,0,0,.17);for(const y of [-.31,.31]){hull(x*.67,y,0,.38,.075);pipe([x*.67,0,0],[x*.67,y,0],.026);box(x*.67,y,0,.20,.035,.21,6);}}
  for(const x of [-.52,.52])for(const z of [-.28,.28]){pipe([x,-.10,z],[x,.30,z],.016);box(x,.30,z,.10,.065,.08,1);box(x,.339,z,.055,.011,.044,4);}
  for(let j=0;j<7;j++){box(-.27+j*.09,.256,0,.06,.023,.16,1);box(-.27+j*.09,-.256,0,.06,.023,.16,6);}
  // Radiator folds, communications mast and a small parabolic dish.
  for(const s of [-1,1]){const x=s*.88;rod([x,0,0],[x,s*.36,0],.035,1);for(let j=0;j<5;j++)box(x,s*(.38+.09*j),0,.34,.085,.024,5);}
  rod([0,.22,0],[0,.70,0],.026,1);for(let i=0;i<32;i++){let a=i*T/32,b=(i+1)*T/32;const p=(r,t)=>[r*Math.cos(t),.70+.11*(r/.19)**2,r*Math.sin(t)];quad(p(.012,a),p(.19,a),p(.19,b),p(.012,b),[0,1,0],0);}
  rod([0,.70,0],[0,.87,0],.015,1);box(0,.87,0,.037,.037,.037,4);
  }
  // V6 orbital port expansion, original geometry (local station coordinate system).
  // Research stations keep the telescope's forward line of sight clear.
  const start=v.length;
  const portSign=kind===2?-1:1;
  const bevel=(cx,cy,cz,sections,m,g=0)=>{ // faceted pressure hull, chamfered cross-section
    const profile=Array.from({length:24},(_,i)=>{const a=-Math.PI/2+i*T/24;const curve=x=>Math.sign(x)*Math.pow(Math.abs(x),.55);return [curve(Math.cos(a)),curve(Math.sin(a))];});
    const p=(s,i)=>[cx+s[0],cy+profile[i][0]*s[1],cz+profile[i][1]*s[2]];
    for(let k=0;k<sections.length-1;k++)for(let i=0;i<profile.length;i++){const j=(i+1)%profile.length,a=p(sections[k],i),b=p(sections[k+1],i),c=p(sections[k+1],j),d=p(sections[k],j);const n=norm(cross(d.map((q,l)=>q-a[l]),b.map((q,l)=>q-a[l])));quad(a,d,c,b,n,m,g);}
    for(const [s,sg] of [[sections[0],-1],[sections.at(-1),1]])for(let i=0;i<profile.length;i++)add([cx+s[0],cy,cz],p(s,i),p(s,(i+1)%profile.length),[sg,0,0],m,g);
  };
  const stripe=(x,y,z,l,w,g=0)=>{for(let i=0;i<Math.ceil(l/.09);i++)box(x-l/2+.045+i*.09,y,z,.042,.008,w,10,g);};
  // Backbone, industrial deck, pressurised fabrication halls and two separate docking lanes.
  hull(2.13,0,0,.53,.13);truss(2.10,3.50,0,0,.115);
  box(2.82,-.24,0,1.48,.14,1.92,1);box(2.82,-.155,0,1.43,.038,1.86,0);
  for(const z of [-.94,.94]){pipe([2.12,-.09,z],[3.56,-.09,z],.036);stripe(2.82,-.125,z*.94,1.34,.045);}
  for(const z of [-.65,.65]){
    // Elevated hangar with open central service bay; parallel ship approach corridors.
    for(const x of [2.28,3.42])for(const zz of [z-.24,z+.24]){box(x,.17,zz,.065,.69,.065,1);box(x,.50,zz,.11,.06,.11,6);}
    for(const zz of [z-.24,z+.24]){pipe([2.24,.48,zz],[3.47,.48,zz],.025);pipe([2.24,.37,zz],[3.47,.37,zz],.017);for(let i=0;i<8;i++){const x=2.28+i*.158;pipe([x,.37,zz],[Math.min(3.45,x+.15),.48,zz],.009);}}
    for(const x of [2.28,2.64,3.0,3.42]){pipe([x,.50,z-.24],[x,.50,z+.24],.022);box(x,.505,z,.085,.025,.43,0);}
    bevel(2.48,.025,z,[[-.23,.12,.16],[-.15,.19,.20],[.15,.19,.20],[.23,.12,.16]],0);for(let i=0;i<5;i++)box(2.30+i*.082,.22,z,.046,.028,.32,i%2?1:6);
    // Two real docking collars with capture guides, warning lights and a hard stop plane.
    rod([3.27,.06,z],[3.65,.06,z],.095,0,0,32);rod([3.60,.06,z],[3.66,.06,z],.13,1,0,48);rod([3.65,.06,z],[3.67,.06,z],.078,7,0,32);
    for(let k=0;k<12;k++){let a=k*T/12;box(3.675,.06+.113*Math.cos(a),z+.113*Math.sin(a),.014,.025,.025,k%3===0?10:1);}
    for(const zz of [z-.19,z+.19]){pipe([3.44,-.10,zz],[4.03,-.10,zz],.018);stripe(3.72,-.075,zz,.53,.035);}
    // Independent freighter and passenger shuttle; nose touches collar at local x=3.67.
    const group=z<0?10:11, cx=4.02, cy=.06;
    bevel(cx,cy,z,[[-.35,.065,.065],[-.24,.13,.14],[.12,.15,.16],[.30,.11,.13]],0,group);
    bevel(cx+.04,cy+.11,z,[[-.24,.035,.115],[-.15,.06,.13],[.06,.06,.12],[.12,.025,.09]],9,group);
    for(const side of [-1,1]){const zz=z+side*.155;bevel(cx+.04,cy-.045,zz,[[-.23,.047,.038],[-.11,.065,.055],[.22,.065,.055],[.28,.045,.04]],6,group);
      for(let k=0;k<5;k++)box(cx-.13+k*.073,cy+.065,z+side*.143,.042,.025,.012,3,group);
      rod([cx+.22,cy-.04,zz],[cx+.33,cy-.04,zz],.056,1,group,24);rod([cx+.33,cy-.04,zz],[cx+.345,cy-.04,zz],.037,11,group,24);
      box(cx-.08,cy+.13,z+side*.09,.045,.015,.03,10,group);}
    for(let k=0;k<4;k++)box(cx-.11+k*.09,cy+.15,z,.05,.014,.14,1,group);
    // V7 layered hull engineering, exhaust bells, recessed control thrusters.
    for(const sy of [-1,1])for(const sz of [-1,1]){
      const zz=z+sz*.137;
      bevel(cx-.01,cy+sy*.109,zz,[[-.19,.012,.018],[-.15,.027,.025],[.12,.027,.027],[.17,.012,.019]],12,group);
      for(let k=0;k<6;k++)box(cx-.13+k*.049,cy+sy*.127,zz,.029,.008,.024,k%3===0?6:1,group);
      rod([cx-.16,cy+sy*.083,zz],[cx+.18,cy+sy*.083,zz],.006,1,group,12);
      rod([cx+.20,cy+sy*.067,zz],[cx+.23,cy+sy*.067,zz],.023,1,group,24);
      rod([cx+.23,cy+sy*.067,zz],[cx+.238,cy+sy*.067,zz],.016,7,group,24);
    }
    for(const zz of [z-.155,z+.155]){
      bevel(cx+.29,cy-.04,zz,[[-.065,.040,.040],[-.02,.051,.051],[.038,.065,.065],[.055,.056,.056]],1,group);
      rod([cx+.345,cy-.04,zz],[cx+.351,cy-.04,zz],.035,11,group,32);
      for(let k=0;k<8;k++){const a=k*T/8;rod([cx+.25,cy-.04+.055*Math.cos(a),zz+.055*Math.sin(a)],[cx+.33,cy-.04+.066*Math.cos(a),zz+.066*Math.sin(a)],.004,6,group,8);}
    }

    if(group===10){ // heavy freight: four individually braced, detachable cargo containers
      for(const sx of [-.10,.12])for(const sz of [-1,1]){const zz=z+sz*.215;bevel(cx+sx,cy-.065,zz,[[-.10,.072,.062],[-.078,.095,.077],[.078,.095,.077],[.10,.072,.062]],6,group);for(const k of [-.068,.068])box(cx+sx+k,cy-.065,zz,.017,.20,.16,1,group);for(let i=0;i<4;i++)box(cx+sx-.067+i*.045,cy+.036,zz,.016,.013,.13,0,group);}
      box(cx+.13,cy+.172,z,.18,.035,.19,1,group);
      for(const zz of [-.085,.085])rod([cx+.15,cy+.18,z+zz],[cx+.15,cy+.27,z+zz],.009,1,group,8);
    }else{ // passenger shuttle: swept fins, observation windows, twin aft radiators
      for(const sz of [-1,1]){const side=z+sz*.17;const A=[cx-.13,cy-.028,side],B=[cx+.23,cy-.028,side],C=[cx+.20,cy-.028,z+sz*.32],D=[cx+.07,cy-.028,z+sz*.29];quad(A,B,C,D,[0,1,0],0,group);quad(D,C,B,A,[0,-1,0],1,group);for(let i=0;i<5;i++)box(cx-.15+i*.06,cy+.088,z+sz*.147,.032,.026,.015,9,group);box(cx+.21,cy+.09,z+sz*.09,.12,.04,.075,1,group);}
    }

  }
  // Industrial central lane: sealed assembly cells, coolant pipes, mobile overhead crane and pallets.
  for(const x of [2.32,2.71,3.1]){bevel(x,.04,0,[[-.17,.12,.16],[-.12,.18,.20],[.12,.18,.20],[.17,.12,.16]],0);box(x,.235,0,.27,.028,.31,6);for(let k=0;k<5;k++)box(x-.12+k*.06,.02,.205,.022,.17,.018,1);for(const z of [-.21,.21])box(x,.12,z,.17,.023,.014,10);}
  for(const z of [-.31,.31]){pipe([2.18,.48,z],[3.46,.48,z],.025);pipe([2.18,-.08,z],[3.46,-.08,z],.021);}
  // Travelling bridge crane, trolley and suspended cargo. All use matching phase.
  for(const z of [-.30,.30])box(2.84,.50,z,.13,.06,.07,6,20);
  box(2.84,.55,0,.11,.075,.66,6,20);box(2.84,.49,0,.15,.09,.16,1,20);rod([2.84,.465,0],[2.84,.405,0],.009,1,22,12);box(2.84,.375,0,.115,.055,.12,0,21);for(const z of [-.047,.047])box(2.84,.375,z,.09,.058,.016,6,21);
  for(let k=0;k<5;k++){const x=2.22+k*.27;box(x,-.096,.39,.17,.08,.14,k%2?6:0);for(let j=0;j<3;j++)box(x-.06+j*.06,-.053,.39,.016,.009,.145,1);}
  // Habitation district on the opposite end: promenade, greenhouse/observation pods, service spine.
  hull(-2.18,0,0,.55,.15);truss(-3.12,-2.15,0,0,.10);box(-2.72,-.20,0,1.15,.12,1.42,1);box(-2.72,-.12,0,1.12,.035,1.38,0);
  for(const z of [-.49,.49]){
    bevel(-2.73,.04,z,[[-.44,.11,.12],[-.35,.19,.19],[.35,.19,.19],[.44,.11,.12]],0);
    for(let i=0;i<10;i++){const x=-3.06+i*.073;box(x,.125,z+(z>0?.19:-.19),.052,.085,.012,9);box(x,.20,z,.052,.023,.23,9);if(i%3===0)box(x,.225,z,.022,.018,.34,1);}
    for(const s of [-1,1])pipe([-3.09,-.02,z+s*.20],[-2.37,-.02,z+s*.20],.018);
  }
  // Panoramic lounge spine, green-lit agricultural cassettes (opaque, no claim of interior walking).
  bevel(-2.72,.04,0,[[-.45,.09,.11],[-.35,.14,.17],[.35,.14,.17],[.45,.09,.11]],9);
  for(let k=0;k<7;k++){const x=-3.04+k*.105;box(x,.20,0,.024,.024,.29,0);box(x,-.07,.19,.068,.014,.028,10);}
  for(const z of [-.25,.25]){stripe(-2.72,-.085,z,.97,.025);for(let k=0;k<5;k++)box(-3.08+k*.18,-.06,z,.07,.035,.065,8);}
  // V7 service deck piping, recessed armor, conduits, panel ribs, and a visible cutaway lounge.
  for(const z of [-.94,.94]){
    for(let k=0;k<13;k++){const x=2.16+k*.108;box(x,-.18,z,.085,.09,.032,12);box(x,-.122,z,.041,.012,.033,k%3===0?10:1);}
    for(const y of [-.22,-.28]){pipe([2.15,y,z*1.014],[3.50,y,z*1.014],.013,6);for(let k=0;k<8;k++)box(2.21+k*.17,y,z*1.014,.018,.041,.04,1);}
  }
  for(const x of [2.32,2.71,3.1])for(const sz of [-1,1]){
    const z=sz*.20;box(x,.025,z,.23,.15,.024,12);
    for(let k=0;k<7;k++)box(x-.10+k*.033,.022,z+sz*.015,.009,.12,.012,7);
    pipe([x-.13,.17,z],[x+.13,.17,z],.013,6);box(x,.17,z+sz*.018,.046,.037,.033,4);
  }
  // Open-air visual cutaway, with a deck, structural glass frame, seating, tables and tiny crew.
  // This is a fictional display gallery, not a pressurized interior simulation.
  const lx=-2.72, lz=0;
  box(lx,.265,lz,1.03,.035,.45,12);
  for(const z of [-.22,.22]){
    for(let k=0;k<8;k++){const x=lx-.47+k*.134;box(x,.33,z,.018,.13,.017,1);}
    pipe([lx-.50,.39,z],[lx+.50,.39,z],.011,1);
    for(let k=0;k<3;k++){const x=lx-.33+k*.33;box(x,.299,z*.69,.18,.038,.105,12);box(x,.335,z*.87,.18,.071,.025,12);box(x,.278,z*.69,.16,.012,.08,1);}
  }
  for(const x of [lx-.28,lx+.28]){rod([x,.28,0],[x,.335,0],.014,1,0,12);box(x,.34,0,.13,.014,.10,0);}
  for(const x of [lx-.45,lx+.45]){box(x,.29,0,.07,.04,.09,6);rod([x,.31,0],[x,.39,0],.022,8,0,12);}
  // scale figures, each with a separate motion group (no user data involved).
  for(const [x,z,g] of [[lx-.11,-.066,30],[lx+.12,.066,31]]){
    rod([x,.285,z],[x,.313,z],.014,13,g,12);rod([x,.315,z],[x,.362,z],.019,12,g,16);rod([x,.365,z],[x,.384,z],.014,13,g,16);
    for(const dz of [-.012,.012]){rod([x,.292,z+dz],[x,.274,z+dz],.007,1,g,8);rod([x,.35,z+dz*1.8],[x,.321,z+dz*2.],.007,13,g,8);}
  }
  if(portSign<0)for(let i=start;i<v.length;i+=24){for(let j=0;j<24;j+=8){v[i+j]*=-1;v[i+j+3]*=-1;} // mirror winding as well
    for(let j=0;j<8;j++){let q=v[i+8+j];v[i+8+j]=v[i+16+j];v[i+16+j]=q;}}

  return new Float32Array(v);
}

// Deterministic class selection: stable for a session across data refreshes.
export function stationClass(id){let h=2166136261;for(const ch of String(id||"")){h=Math.imul(h^ch.charCodeAt(0),16777619);}return (h>>>0)%4;}
export const STATION_NAMES=["远航级 · 双环指挥站","巨构级 · 工业物流港","深瞳级 · 科研观测站","星城级 · 旋转轨道城"];
