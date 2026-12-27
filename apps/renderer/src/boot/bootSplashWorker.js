// SPDX-License-Identifier: GPL-3.0-only

/**
 * The opening of Aurune. A point of light sends a sound wave over a sea of dust; the wave lifts the dust, and
 * the dust gathers into the mark while its star draws the orbit.
 *
 * Runs in a worker on an OffscreenCanvas, because the main thread is busy loading the application meanwhile.
 * The build turns this file into text and puts it into index.html (see bootSplashPlugin.ts), so it cannot
 * import anything. Every position is a function of time and nothing is kept between frames.
 */

const GLSL_COMMON = `#version 300 es
precision highp float;
#define PI 3.14159265
float hash(float n){ return fract(sin(n*127.1)*43758.5453); }
float ease(float a,float b,float x){ x=clamp((x-a)/(b-a),0.,1.); return x*x*(3.-2.*x); }
float outExpo(float x){ x=clamp(x,0.,1.); return 1.-pow(2.,-9.*x)*(1.-x); }
`;

/** Height of the sea. Waves run outwards from below the mark: one at the ignition, one when the mark is done. */
const GLSL_SEA = `
uniform float u_t; uniform float u_leave; uniform vec2 u_px;
const float FLOOR = -1.02;
float ring(float r,float t0,float speed,float width){
  float age = u_t-t0; if(age<0.) return 0.;
  float d = (r-age*speed)/width;
  return exp(-d*d)*exp(-age*.75);
}
float sea(vec2 p,out float light){
  float r = length(p);
  float first = ring(r,.22,3.6,.42), done = ring(r,1.66,4.6,.62);
  float swell = sin(p.x*1.15+u_t*.9)*.035+sin(p.y*1.7-u_t*1.1+p.x*.6)*.04+sin((p.x+p.y)*3.1+u_t*1.7)*.012;
  // Then it goes on breathing for as long as the application needs
  float t = u_t-2.75, turn = floor(max(t,0.)/2.1), again = t<0. ? 0. : ring(r,2.75+turn*2.1,3.2,.60)*.75;
  light = first*1.25+done+again;
  return swell+first*.30*cos((r-(u_t-.22)*3.6)*5.)+done*.24+again*.20;
}
/** World to clip space. The camera stands a little above the water and flies ahead when the splash leaves. */
vec4 view(vec3 p){
  float go = u_leave*u_leave;
  p -= vec3(0.,.12,4.3-go*3.4);
  float a = .055; p.yz = mat2(cos(a),sin(a),-sin(a),cos(a))*p.yz;
  float f = 1.9;
  return vec4(p.x*f*u_px.y/u_px.x,p.y*f,0.,-p.z);
}
`;

const SEA_VS =
  GLSL_COMMON +
  GLSL_SEA +
  `
layout(location=0) in vec2 a_p;
uniform vec2 u_grid; uniform float u_unit;
out float v_a; out float v_warm; out float v_soft;
void main(){
  float id = float(gl_InstanceID+gl_VertexID);
  vec2 cell = vec2(mod(id,u_grid.x),floor(id/u_grid.x));
  float row = cell.y/u_grid.y;
  vec2 jig = vec2(hash(id),hash(id+.37))-.5;
  float z = mix(3.6,-9.5,row*row*.55+row*.45)+jig.y*.10;
  float spread = 2.4+(4.3-z)*1.05;
  vec2 g = vec2(((cell.x+jig.x*.7)/u_grid.x*2.-1.)*spread,z);
  float light; float h = sea(g,light);
  vec4 c = view(vec3(g.x,FLOOR+h,g.y));
  gl_Position = c;
  float depth = c.w;
  // Dust seen out of focus close to the camera
  v_soft = ease(2.6,.9,depth);
  float size = (.0115+.006*hash(id+9.))*u_px.y/max(depth,.4);
  gl_PointSize = clamp(size*(1.+v_soft*2.6),1.,34.*u_unit);
  float seen = ease(.12,1.1,u_t-length(g)*.085);
  float far = exp(-max(0.,depth-3.)*.20);
  float glint = .45+.55*pow(.5+.5*sin(u_t*(1.+hash(id+3.)*2.)+hash(id+5.)*6.28),3.);
  v_warm = clamp(light,0.,1.);
  v_a = seen*far*(.30+.40*glint+h*1.6+light*1.15)/(1.+v_soft*5.)*min(1.,size*.8)*(1.-ease(.55,1.,u_leave));
  if(c.w<.12) gl_Position = vec4(2.,2.,2.,1.);
}`;

const DUST_FS =
  GLSL_COMMON +
  `
in float v_a; in float v_warm; in float v_soft; out vec4 o;
void main(){
  float d = length(gl_PointCoord*2.-1.); if(d>1.) discard;
  float grain = mix(exp(-d*d*3.6),smoothstep(1.,.82,d)*.6,v_soft);
  vec3 c = mix(vec3(.80,.57,.25),vec3(1.,.93,.76),v_warm);
  o = vec4(c*grain*v_a,1.);
}`;

/** One grain of the mark: it lies on the sea, is lifted by the wave, spirals in and lands on its place. */
const MOTE_VS =
  GLSL_COMMON +
  GLSL_SEA +
  `
layout(location=0) in vec4 a_g; // place on the mark (-1..1), arrival 0..1, 1 = orbit
uniform vec4 u_mark; uniform float u_unit;
out float v_a; out float v_warm; out float v_soft;
void main(){
  float id = float(gl_VertexID), h1 = hash(id), h2 = hash(id+.31), h3 = hash(id+.67);
  float an = h1*6.2832, r = .35+2.9*sqrt(h2);
  vec2 g = vec2(cos(an),sin(an))*r; g.y = g.y*.8-.4;
  float light; float h = sea(g,light);
  vec4 c = view(vec3(g.x,FLOOR+h,g.y));
  vec2 from = c.xy/c.w;
  float lift = .30+r*.13+h3*.16, land = mix(1.06+.34*a_g.z,.98+.52*a_g.z,a_g.w)+h3*.10;
  float k = clamp((u_t-lift)/(land-lift),0.,1.), e = k*k*(3.-2.*k); e = mix(e,e*e,.35);
  vec2 to = (u_mark.xy+a_g.xy*u_mark.z)/u_px*2.-1.; to.y = -to.y;
  float asp = u_px.x/u_px.y;
  vec2 d = (from-to)*vec2(asp,1.);
  // The way in is a spiral around the place where the grain belongs
  float turn = (1.-e)*e*(2.6+1.6*h1)*(a_g.w>.5?1.25:1.);
  d = mat2(cos(turn),sin(turn),-sin(turn),cos(turn))*d*(1.-e);
  d += vec2(sin(k*9.+h1*6.28),cos(k*8.+h2*6.28))*.035*sin(k*PI);
  vec2 p = to+d/vec2(asp,1.);
  // Most grains melt into the metal, a few stay as sparks and drift away
  float stay = step(.93,h2), gone = u_t-land;
  vec2 up = vec2(sin(gone*1.3+h1*6.28)*.05,.10+h3*.12)*max(0.,gone)*stay;
  p += up/vec2(asp,1.);
  p *= 1.+u_leave*u_leave*2.4;
  gl_Position = vec4(p,0.,1.);
  float fly = sin(k*PI);
  gl_PointSize = clamp((1.5+1.7*h3+fly*1.6)*u_unit,1.,12.*u_unit);
  v_soft = 0.;
  v_warm = mix(.25,1.,e);
  float born = ease(lift-.10,lift+.16,u_t);
  float melt = stay>.5 ? ease(1.6,.2,gone)*(.5+.5*sin(gone*7.+h1*6.28)) : ease(.34,.04,gone);
  v_a = born*melt*(.34+.5*fly+.4*e)*(1.-ease(.2,.8,u_leave));
}`;

const QUAD_VS =
  GLSL_COMMON +
  `
layout(location=0) in vec2 a_p; out vec2 v_uv;
void main(){ v_uv = a_p*.5+.5; gl_Position = vec4(a_p,0.,1.); }`;

const SKY_FS =
  GLSL_COMMON +
  `
in vec2 v_uv; out vec4 o;
uniform vec2 u_px; uniform float u_t, u_leave; uniform vec4 u_mark;
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); float n=i.x+i.y*57.;
  return mix(mix(hash(n),hash(n+1.),f.x),mix(hash(n+57.),hash(n+58.),f.x),f.y); }
void main(){
  vec2 p = vec2(v_uv.x,1.-v_uv.y)*u_px, m = (p-u_mark.xy)/u_px.y;
  float r = length(m*vec2(.82,1.));
  float up = ease(.1,1.7,u_t), flash = exp(-pow((u_t-1.62)/.20,2.));
  vec3 c = vec3(.105,.080,.043)*exp(-r*r*5.5)*up+vec3(.036,.028,.018)*exp(-r*1.7)*up;
  c += vec3(.30,.215,.105)*exp(-r*r*26.)*flash*.75;
  // A faint curtain of light above the horizon, warm at its foot and cool on top
  float y = v_uv.y-.335, x = (v_uv.x-.5)*u_px.x/u_px.y;
  float fold = noise(vec2(x*2.1+u_t*.12,u_t*.10))*.6+noise(vec2(x*5.3-u_t*.16,3.+u_t*.13))*.4;
  float ray = .55+.45*noise(vec2(x*17.+fold*3.,u_t*.3));
  float veil = smoothstep(-.10,.13,y)*exp(-max(y,0.)*(3.4+4.5*(1.-fold)))*fold*fold*ray*ease(.5,2.1,u_t)*exp(-x*x*.35);
  c += mix(vec3(.21,.145,.065),vec3(.045,.085,.135),smoothstep(.06,.34,y))*veil*3.2;
  // The ignition: a point on the horizon that opens into a thin line
  float born = ease(.0,.16,u_t)*exp(-max(0.,u_t-.22)*3.4);
  vec2 q = vec2(x,(v_uv.y-.335));
  c += vec3(1.,.86,.60)*born*(exp(-length(q)*62.)*1.5+exp(-abs(q.y)*420.)*exp(-abs(q.x)*(9.-6.5*ease(.1,.6,u_t)))*.9+exp(-length(q)*9.)*.16);
  c *= 1.-ease(.3,1.,u_leave);
  c += (hash(dot(floor(gl_FragCoord.xy),vec2(1.,113.7))+u_t)-.5)/255.;
  o = vec4(c,1.);
}`;

/** The mark in liquid gold. r: the A, g: the orbit, b: the way along the orbit. */
const MARK_FS =
  GLSL_COMMON +
  `
in vec2 v_uv; out vec4 o;
uniform sampler2D u_tex, u_relief; uniform vec2 u_px; uniform float u_t, u_leave; uniform vec4 u_mark;
vec4 at(vec2 q,float l){ return textureLod(u_tex,q*.5+.5,l); }
vec2 relief(vec2 q){ return textureLod(u_relief,q*.5+.5,2.2).rg; }
/** Polished metal: a warm body, a dark horizon that wanders through it, and a bright upper edge. */
vec3 metal(vec2 q,vec2 n){
  float diag = clamp(.5+(q.x-q.y)*.55,0.,1.);
  vec3 gold = mix(vec3(.60,.41,.15),vec3(.93,.78,.50),smoothstep(0.,.55,diag));
  gold = mix(gold,vec3(1.,.955,.86),smoothstep(.5,1.,diag));
  float env = sin((q.x*1.0-q.y*1.3+n.x*1.1-n.y*1.5)*4.2-u_t*1.25);
  float lit = clamp(dot(n,vec2(-.45,-.9))*1.5,-1.,1.);
  vec3 c = gold*(.86+.20*env);
  return c*(1.-.50*max(0.,-lit))+vec3(1.,.93,.76)*pow(max(0.,lit),2.)*.55;
}
void main(){
  vec2 p = vec2(v_uv.x,1.-v_uv.y)*u_px;
  float zoom = 1.+u_leave*u_leave*7.;
  vec2 q = (p-u_mark.xy)/(u_mark.z*zoom);
  if(max(abs(q.x),abs(q.y))>1.){ o = vec4(0.); return; }
  float fine = max(0.,log2(512./(u_mark.z*zoom)))+u_leave*3.;
  vec4 s = at(q,fine);
  float rise = 1.-(q.y*.5+.5);
  // The body fills from the foot to the tip, the orbit follows its star
  float body = s.r*ease(0.,.20,ease(.98,1.56,u_t)*1.28-rise*1.06);
  float head = ease(.88,1.58,u_t)*1.04;
  float orbit = s.g*smoothstep(0.,.03,head-at(q,0.).b);
  vec2 e = vec2(.013,0.);
  vec2 dx = relief(q+e.xy)-relief(q-e.xy), dy = relief(q+e.yx)-relief(q-e.yx);
  vec3 bodyC = metal(q,vec2(dx.x,dy.x)*1.8), ringC = metal(q*1.25,vec2(dx.y,dy.y)*2.7);
  // The orbit passes in front and throws a soft shadow on the legs
  bodyC *= 1.-.55*smoothstep(.02,.42,relief(q+vec2(-.008,-.022)).g)*smoothstep(1.3,1.7,u_t);
  vec3 c = mix(bodyC,ringC,orbit);
  float a = max(body,orbit);
  // One sweep of light once it is complete, and more while the application is still loading
  float cyc = u_t<3.4 ? u_t-1.72 : mod(u_t-3.4,3.2)-.2;
  c += vec3(1.,.95,.82)*exp(-pow((q.x*.8-q.y*.45-(cyc*2.7-1.3))/.15,2.))*.60;
  // White hot while it forms
  float hot = exp(-max(0.,u_t-1.50)*3.6);
  c = mix(c,vec3(1.,.95,.83),hot*.72);
  vec4 g4 = at(q,5.2), g3 = at(q,3.6);
  float halo = (g4.r*ease(1.1,1.6,u_t)+g4.g*smoothstep(-.1,.15,head-g4.b*1.1))*.24+(g3.r+g3.g)*.10*ease(1.05,1.7,u_t);
  float edge = smoothstep(1.,.62,max(abs(q.x),abs(q.y)));
  vec3 add = vec3(1.,.72,.34)*halo*(.42+1.1*hot+.35*exp(-pow((u_t-1.66)/.16,2.)))*edge;
  float leave = 1.-ease(.25,.85,u_leave);
  o = vec4((c*a+add*(1.-a))*leave,a*leave);
}`;

/** The star at the head of the orbit. It comes to rest where it stands in the mark. */
const STAR_FS =
  GLSL_COMMON +
  `
in vec2 v_uv; out vec4 o;
uniform vec2 u_px, u_star; uniform float u_t, u_leave; uniform vec4 u_mark;
void main(){
  float zoom = 1.+u_leave*u_leave*7.;
  vec2 p = (vec2(v_uv.x,1.-v_uv.y)*u_px-u_mark.xy-(u_star-u_mark.xy)*zoom)/(u_mark.z*zoom);
  float d = length(p), on = ease(.84,.98,u_t)*(1.-ease(0.,.5,u_leave));
  if(on<=0.||d>1.1){ o = vec4(0.); return; }
  float run = 1.-ease(1.45,1.9,u_t), beat = .5+.5*sin(u_t*2.6);
  float core = smoothstep(.088,.070,d);
  float glow = exp(-d*13.)*(.55+.9*run+.16*beat)+exp(-d*4.2)*.16*(run+.35);
  float flare = exp(-abs(p.y)*95.)*exp(-abs(p.x)*4.6)*(.55*run+.20+.10*beat)+exp(-abs(p.x)*110.)*exp(-abs(p.y)*9.)*.22;
  o = vec4((vec3(1.,.97,.89)*core+vec3(1.,.82,.52)*(glow+flare))*on*smoothstep(1.1,.7,d),core*on);
}`;

/** Letters come into focus one after another while the word draws together. */
const TEXT_VS =
  GLSL_COMMON +
  `
layout(location=0) in vec2 a_p;
uniform vec2 u_px; uniform vec4 u_box; uniform vec4 u_uv; uniform float u_leave; out vec2 v_uv; out vec2 v_at;
void main(){
  vec2 k = a_p*.5+.5; k.y = 1.-k.y;
  vec2 p = u_box.xy+k*u_box.zw;
  p = (p-u_px*vec2(.5,.44))*(1.+u_leave*u_leave*1.5)+u_px*vec2(.5,.44);
  v_uv = u_uv.xy+k*u_uv.zw; v_at = p;
  gl_Position = vec4(p.x/u_px.x*2.-1.,1.-p.y/u_px.y*2.,0.,1.);
}`;
const TEXT_FS =
  GLSL_COMMON +
  `
in vec2 v_uv; in vec2 v_at; out vec4 o;
uniform sampler2D u_tex; uniform vec2 u_px; uniform float u_in, u_dim, u_t, u_leave, u_wide;
void main(){
  float k = outExpo(u_in), lod = (1.-k)*4.6+u_leave*4.;
  float a = textureLod(u_tex,v_uv,lod).a, halo = textureLod(u_tex,v_uv,4.4).a;
  float x = (v_at.x-u_px.x*.5)/u_wide;
  vec3 c = mix(vec3(1.,.98,.94),vec3(.93,.80,.53),smoothstep(-.6,.75,x));
  float cyc = u_t<3.4 ? u_t-1.95 : mod(u_t-3.4,3.2)-.45;
  c += vec3(.5,.42,.25)*exp(-pow((x-(cyc*1.9-.75))/.10,2.));
  c = mix(vec3(1.,.93,.78),c,ease(.2,.9,u_in));
  float v = ease(0.,.35,u_in)*u_dim*(1.-ease(.05,.55,u_leave));
  float glow = halo*(.10+.55*(1.-ease(.15,1.,u_in)))*(1.-a);
  o = vec4((c*a+vec3(1.,.72,.34)*glow)*v,a*v);
}`;

let gl = null;
let canvas = null;
let programs = {};
let mark = null;
let word = null;
let sub = null;
let subFrom = 2;
let motes = null;
let quad = null;
let moteCount = 0;
let size = { w: 1, h: 1, dpr: 1 };
let quality = 1;
let startedAt = -1;
let leaveAt = -1;
let pinned = -1;
let slow = 0;
let last = 0;

const LEAVE_MS = 760;
/** index.html fades in the plain mark after this time if nothing has been drawn yet. */
const PLAIN_AFTER_MS = 1200;
/** Too late to begin at all: the application is about to open. */
const GIVE_UP_MS = 3000;
let openedAt = 0;
/** The mark is drawn in the 88 x 88 box of the brand icon, seen from its middle. */
const BOX = 88;
const TAIL = [[35, 28], [16, 35], [11, 48], [18, 52]];
const FRONT = [
  [[18, 52], [23, 56], [38, 55], [55, 46]],
  [[55, 46], [76, 34], [73, 22], [55, 24]],
];
const bez = (c, t) => {
  const u = 1 - t;
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1].map((i) => c.reduce((s, p, j) => s + p[i] * k[j], 0));
};
/** The orbit as the star runs it: down the back, around the foot and up the front. */
const ORBIT = (() => {
  const pts = [];
  [TAIL, ...FRONT].forEach((c, part) => {
    for (let i = part ? 1 : 0; i <= 60; i++) pts.push([...bez(c, i / 60), part ? 3.2 : 2.1]);
  });
  let sum = 0;
  const at = pts.map((p, i) => (i ? (sum += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1])) : 0));
  return pts.map((p, i) => ({ x: p[0], y: p[1], w: p[2], t: at[i] / sum }));
})();
const orbitAt = (t) => {
  let i = 1;
  while (i < ORBIT.length - 1 && ORBIT[i].t < t) i++;
  const a = ORBIT[i - 1];
  const b = ORBIT[i];
  const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t || 1)));
  return [a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f];
};
const ease = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** All programs are handed to the driver before the first one is waited for, so it can work on them side by side. */
function buildPrograms(list) {
  const made = Object.entries(list).map(([name, sources]) => {
    const p = gl.createProgram();
    const shaders = sources.map((src, i) => {
      const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
      return s;
    });
    gl.linkProgram(p);
    return { name, p, shaders };
  });
  const out = {};
  for (const { name, p, shaders } of made) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error(name + ': ' + shaders.map((s) => gl.getShaderInfoLog(s)).join(' ') + gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name;
      u[n] = gl.getUniformLocation(p, n);
    }
    out[name] = { p, u };
  }
  return out;
}

function texture(source) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function drawMark() {
  const n = 1024;
  const c = new OffscreenCanvas(n, n);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000';
  x.fillRect(0, 0, n, n);
  // Margin around the box, so that the glow has room to fade
  const k = (n / BOX) * 0.78;
  x.setTransform(k, 0, 0, k, n / 2 - 44 * k, n / 2 - 44 * k);
  const orbit = (paint) => {
    for (let i = 1; i < ORBIT.length; i++) {
      const a = ORBIT[i - 1];
      const b = ORBIT[i];
      paint(a, b);
      x.beginPath();
      x.moveTo(a.x, a.y);
      x.lineTo(b.x, b.y);
      x.stroke();
    }
  };
  x.lineCap = 'round';
  orbit((a, b) => {
    x.strokeStyle = `rgb(0,0,${Math.round(b.t * 255)})`;
    x.lineWidth = 9;
  });
  x.globalCompositeOperation = 'lighter';
  x.strokeStyle = 'rgb(255,0,0)';
  x.lineWidth = 5.2;
  x.lineCap = 'butt';
  x.lineJoin = 'miter';
  x.beginPath();
  x.moveTo(27, 66);
  x.lineTo(44, 20);
  x.lineTo(61, 66);
  x.stroke();
  x.lineCap = 'round';
  x.strokeStyle = 'rgb(0,255,0)';
  for (const [part, w] of [[[TAIL], 2.1], [FRONT, 3.2]]) {
    x.lineWidth = w;
    x.beginPath();
    x.moveTo(...part[0][0]);
    for (const b of part) x.bezierCurveTo(...b[1], ...b[2], ...b[3]);
    x.stroke();
  }
  const px = x.getImageData(0, 0, n, n).data;
  // Where the grains land
  const body = [];
  const ring = [];
  for (let y = 0; y < n; y += 2)
    for (let q = 0; q < n; q += 2) {
      const i = (y * n + q) * 4;
      if (px[i + 1] > 200) ring.push([q, y, px[i + 2] / 255]);
      else if (px[i] > 200) body.push([q, y]);
    }
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  moteCount = 6400;
  const data = new Float32Array(moteCount * 4);
  for (let i = 0; i < moteCount; i++) {
    const onRing = i % 5 < 2;
    const from = onRing ? ring : body;
    const p = from[Math.floor(rand() * from.length)];
    data.set([(p[0] / n) * 2 - 1, (p[1] / n) * 2 - 1, onRing ? p[2] : 1 - p[1] / n, onRing ? 1 : 0], i * 4);
  }
  // The same shapes with round shoulders: their slope is what catches the light
  const soft = new OffscreenCanvas(n, n);
  const y = soft.getContext('2d');
  y.fillStyle = '#000';
  y.fillRect(0, 0, n, n);
  y.filter = `blur(${Math.round(k * 0.85)}px)`;
  y.drawImage(c, 0, 0);
  return { tex: texture(c), relief: texture(soft), data };
}

/** The letters of the name as strokes, one em = 1. Drawn here, because asking for a font waits for the application. */
const CAP = 0.7;
const LETTERS = {
  A: [0.62, 'M.02,.71 L.31,.01 L.60,.71 M.115,.475 L.505,.475'],
  U: [0.54, 'M.03,0 L.03,.44 C.03,.60 .13,.672 .27,.672 C.41,.672 .51,.60 .51,.44 L.51,0'],
  R: [0.5, 'M.03,.7 L.03,.028 L.25,.028 C.39,.028 .45,.10 .45,.195 C.45,.29 .39,.362 .25,.362 L.03,.362 M.255,.362 L.475,.7'],
  N: [0.56, 'M.03,.7 L.03,-.01 L.53,.71 L.53,0'],
  E: [0.44, 'M.44,.028 L.03,.028 L.03,.672 L.44,.672 M.03,.342 L.40,.342'],
};

function lettering(text, px, tracking) {
  const pad = 0.36;
  const glyphs = Array.from(text).map((ch) => LETTERS[ch]);
  const c = new OffscreenCanvas(Math.ceil(glyphs.reduce((s, g) => s + g[0] + pad * 2, 0) * px), Math.ceil(px * 1.5));
  const x = c.getContext('2d');
  x.strokeStyle = '#fff';
  x.lineWidth = 0.046;
  x.miterLimit = 12;
  let at = 0;
  const letters = glyphs.map(([w, path]) => {
    x.setTransform(px, 0, 0, px, (at + pad) * px, c.height / 2 - (CAP / 2) * px);
    // Cut level at the top and the foot, like the letters of a typeface
    x.save();
    x.beginPath();
    x.rect(0, 0, w, CAP);
    x.clip();
    x.stroke(new Path2D(path));
    x.restore();
    const cell = w + pad * 2;
    const out = { u: (at * px) / c.width, uw: (cell * px) / c.width, w, cell };
    at += cell;
    return out;
  });
  const total = letters.reduce((s, l) => s + l.w, 0) + tracking * (letters.length - 1);
  return { source: c, letters, gap: tracking, total, tall: c.height / px, pad };
}

/** The small line below the name does need a font. A second worker waits for it and hands over the picture. */
function drawText(text, weight, px, tracking, family) {
  const c = new OffscreenCanvas(8, 8);
  const x = c.getContext('2d');
  const font = `${weight} ${px}px ${family}`;
  x.font = font;
  const widths = Array.from(text).map((ch) => x.measureText(ch).width);
  const pad = px * 0.36;
  const cell = widths.map((w) => w + pad * 2);
  c.width = Math.ceil(cell.reduce((s, w) => s + w, 0));
  c.height = Math.ceil(px * 1.7);
  x.font = font;
  x.fillStyle = '#fff';
  x.textBaseline = 'middle';
  let at = 0;
  const letters = Array.from(text).map((ch, i) => {
    x.fillText(ch, at + pad, c.height / 2);
    const out = { u: at / c.width, uw: cell[i] / c.width, w: widths[i] / px, cell: cell[i] / px };
    at += cell[i];
    return out;
  });
  const total = letters.reduce((s, l) => s + l.w, 0) + tracking * (letters.length - 1);
  return { source: c, letters, gap: tracking, total, tall: c.height / px, pad: pad / px };
}

/**
 * The page can only put the canvas on screen while its own thread is free, and that is over once the application
 * starts to load. So an empty, see-through picture is handed over first and everything else is prepared after it.
 */
function openCanvas() {
  canvas.width = Math.max(2, Math.round(size.w * size.dpr));
  canvas.height = Math.max(2, Math.round(size.h * size.dpr));
  gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no webgl2');
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

function setup() {
  gl.getExtension('KHR_parallel_shader_compile');
  programs = buildPrograms({
    sky: [QUAD_VS, SKY_FS],
    sea: [SEA_VS, DUST_FS],
    mote: [MOTE_VS, DUST_FS],
    mark: [QUAD_VS, MARK_FS],
    star: [QUAD_VS, STAR_FS],
    text: [TEXT_VS, TEXT_FS],
  });
  const m = drawMark();
  mark = m;
  word = lettering('AURUNE', 220, 0.2);
  word.tex = texture(word.source);
  const buffer = (data, n) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, n, gl.FLOAT, false, 0, 0);
    return vao;
  };
  quad = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2);
  motes = buffer(m.data, 4);
}

function draw(t, leave) {
  const W = Math.max(2, Math.round(size.w * size.dpr * quality));
  const H = Math.max(2, Math.round(size.h * size.dpr * quality));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  gl.viewport(0, 0, W, H);
  const unit = H / size.h;
  // On a window as small as a phone everything keeps its proportions
  const base = Math.min(size.h * 0.30, size.w * 0.46, 300) * unit;
  const half = base / 2 / 0.78;
  const markAt = [W / 2, H * 0.385, half, 0];
  const run = ease(0.88, 1.58, t);
  const [sx, sy] = orbitAt(Math.min(1, run * 1.02));
  // It settles a hair above the end of the stroke, as in the icon
  const rest = ease(1.45, 1.75, t);
  const star = [
    markAt[0] + ((sx + 2 * rest - 44) / BOX) * base,
    markAt[1] + ((sy - 44) / BOX) * base,
  ];
  const use = (name) => {
    const { p, u } = programs[name];
    gl.useProgram(p);
    if (u.u_px) gl.uniform2f(u.u_px, W, H);
    if (u.u_t) gl.uniform1f(u.u_t, t);
    if (u.u_leave) gl.uniform1f(u.u_leave, leave);
    if (u.u_mark) gl.uniform4f(u.u_mark, ...markAt);
    if (u.u_star) gl.uniform2f(u.u_star, ...star);
    if (u.u_unit) gl.uniform1f(u.u_unit, unit);
    return u;
  };
  gl.disable(gl.BLEND);
  gl.bindVertexArray(quad);
  use('sky');
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  let u = use('sea');
  const cols = 170;
  const rows = 92;
  gl.uniform2f(u.u_grid, cols, rows);
  gl.drawArrays(gl.POINTS, 0, cols * rows);

  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.activeTexture(gl.TEXTURE0);
  if (t > 0.86) {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, mark.relief);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, mark.tex);
    u = use('mark');
    gl.uniform1i(u.u_tex, 0);
    gl.uniform1i(u.u_relief, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.bindVertexArray(motes);
  use('mote');
  gl.drawArrays(gl.POINTS, 0, moteCount);
  gl.bindVertexArray(quad);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  use('star');
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  const line = (txt, px, y, from, each, long, spread, dim) => {
    gl.bindTexture(gl.TEXTURE_2D, txt.tex);
    u = use('text');
    gl.uniform1i(u.u_tex, 0);
    const wide = txt.total * px;
    gl.uniform1f(u.u_wide, wide);
    gl.uniform1f(u.u_dim, dim);
    // The word starts a little too wide and draws together
    const k = 1 - Math.pow(1 - Math.max(0, Math.min(1, (t - from) / (long + each * txt.letters.length))), 4);
    const loose = (1 - k) * spread;
    let x = W / 2 - ((txt.total + loose * (txt.letters.length - 1)) * px) / 2;
    txt.letters.forEach((l, i) => {
      const seen = (t - from - i * each) / long;
      if (seen > 0) {
        gl.uniform1f(u.u_in, Math.min(1, seen));
        gl.uniform4f(u.u_box, x - txt.pad * px, y - (txt.tall * px) / 2, l.cell * px, txt.tall * px);
        gl.uniform4f(u.u_uv, l.u, 0, l.uw, 1);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      x += (l.w + txt.gap + loose) * px;
    });
  };
  const letter = Math.min(base * 0.275, (size.w * unit * 0.8) / word.total);
  line(word, letter, H * 0.385 + base * 0.665, 1.48, 0.065, 0.62, 0.22, 1);
  if (sub) line(sub, letter * 0.235, H * 0.385 + base * 0.665 + letter * 0.98, subFrom, 0.035, 0.5, 0.3, 0.72);
}

function frame(now) {
  if (!gl) return;
  if (pinned >= 0) return;
  if (startedAt < 0) {
    // When the plain mark has been up for a while, the opening joins in where the flash turns dust into gold
    const late = performance.timeOrigin + performance.now() - openedAt;
    const phase = late > PLAIN_AFTER_MS ? 1.34 : 0;
    startedAt = now - phase * 1000;
    self.postMessage({ type: 'started', at: performance.timeOrigin + performance.now() - phase * 1000 });
  } else {
    // The application holds up the graphics chip while it prepares its own pictures. The story waits, it never skips.
    const lost = now - last - 50;
    if (lost > 0) {
      startedAt += lost;
      if (leaveAt >= 0) leaveAt += lost;
      else self.postMessage({ type: 'held', ms: lost });
    }
    // A slow graphics chip gets fewer pixels rather than fewer frames
    slow = now - last > 34 ? slow + 1 : Math.max(0, slow - 0.25);
    if (slow > 7 && quality > 0.45) {
      quality *= 0.72;
      slow = 0;
    }
  }
  last = now;
  const leave = leaveAt < 0 ? 0 : Math.min(1, (now - leaveAt) / LEAVE_MS);
  draw((now - startedAt) / 1000, leave);
  if (leave >= 1) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    gl = null;
    self.postMessage({ type: 'gone' });
    return;
  }
  self.requestAnimationFrame(frame);
}

function takeSubtitle(ev) {
  if (!gl) return;
  sub = ev.data;
  sub.tex = texture(sub.source);
  if (startedAt >= 0) subFrom = Math.max(2, (performance.now() - startedAt) / 1000);
}

self.onmessage = (ev) => {
  const m = ev.data;
  if (m.type === 'subtitle') {
    const line = drawText('3D 空间声场', 400, 64, 0.62, "'Microsoft YaHei UI', 'PingFang SC', 'Noto Sans CJK SC', 'Segoe UI', system-ui, sans-serif");
    line.source = line.source.transferToImageBitmap();
    m.port.postMessage(line, [line.source]);
    self.close();
  } else if (m.type === 'start') {
    canvas = m.canvas;
    size = m.size;
    openedAt = m.openedAt;
    const guarded = (step) => {
      try {
        step();
      } catch (err) {
        gl = null;
        self.postMessage({ type: 'failed', reason: String(err && err.message) });
      }
    };
    guarded(() => {
      openCanvas();
      setTimeout(() => guarded(() => {
        setup();
        if (performance.timeOrigin + performance.now() - openedAt > GIVE_UP_MS) throw new Error('late');
        m.port.onmessage = takeSubtitle;
        self.requestAnimationFrame(frame);
      }));
    });
  } else if (m.type === 'size') {
    size = m.size;
  } else if (m.type === 'leave') {
    if (leaveAt < 0) leaveAt = performance.now();
  } else if (m.type === 'pin' && gl) {
    // For looking at a single moment while working on it
    pinned = m.t;
    draw(m.t, m.leave || 0);
    self.postMessage({ type: 'pinned' });
  }
};
