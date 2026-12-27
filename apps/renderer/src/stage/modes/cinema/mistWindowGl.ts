// SPDX-License-Identifier: GPL-3.0-only

/**
 * WebGL2 picture of the misted window, from the outside in: a view out of focus, the rain on the outer face of
 * the glass (every drop shows the view upside down), the breath on the inner face, and the finger strokes that
 * open it. Drops therefore always lie behind the writing.
 *
 * All positions handed in are CSS pixels with y pointing down.
 */

import type { GlyphField } from './handwriting';
import { LIGHT_FLOATS, SEGMENT_FLOATS, VIEWS, type GlyphMark, type ViewKind } from './mistWindowScene';

/** Floats per drop: x y radius stretch seed alpha */
export const DROP_FLOATS = 6;

export interface MistFrame {
  w: number;
  h: number;
  accent: readonly [number, number, number];
  timeSec: number;
  /** What is outside; two while one replaces the other */
  views: Array<{ kind: ViewKind; gain: number; lights: Float32Array; lightCount: number }>;
  /** Colour the mist takes on from outside */
  tint: readonly [number, number, number];
  /** Finger strokes, one entry per line still on the glass */
  lines: Array<{ marks: GlyphMark[]; segments: Float32Array; count: number; nowSec: number; clear: number }>;
  /** Tracks of running water, same layout as finger segments: channel 1 on the inner face, 2 on the outer */
  trails: Float32Array;
  trailCount: number;
  drops: Float32Array;
  dropCount: number;
  /** x, y, radius, amount of a fresh breath on the glass */
  breath: readonly [number, number, number, number];
  fog: number;
  lamp: number;
  transparent: boolean;
}

const QUAD = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_p;
out vec2 v_uv;
void main(){ v_uv = vec2(a_p.x*.5+.5, .5-a_p.y*.5); gl_Position = vec4(a_p,0.,1.); }`;

const NOISE = `
float hash(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+17.1; a*=.5; } return s; }`;

/** What is outside, without its lamps. All shapes are large: nothing out there is in focus. */
const PLATE_FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform float u_aspect, u_t, u_gain; uniform int u_view; uniform vec3 u_accent;
${NOISE}
// On an upright screen the view is drawn in, but the sun and the moon stay round
float far(vec2 d){ return length(d*vec2(u_aspect/max(u_aspect,1.),1.)); }
float ridge(float x, float s){ return noise(vec2(x,s))*.65 + noise(vec2(x*2.3,s+7.))*.35; }
vec3 street(vec2 p){
  vec2 q = p-vec2(.0,.47);
  float r = length(q*vec2(.8,1.));
  vec3 sky = mix(vec3(.040,.085,.17), vec3(.012,.028,.075), smoothstep(-.02,-.5,q.y));
  sky += vec3(.16,.08,.05)*exp(-r*r*40.) + u_accent*.05*exp(-r*r*9.);
  // Fronts step up towards the viewer
  float side = abs(q.x);
  float k = floor(log(max(side,.02))*3.4 + (q.x>0.? .4:0.));
  float roof = side*(.78+.5*hash(vec2(k, q.x>0.? 3.:9.)));
  float wall = smoothstep(-.012,.02, q.y+roof+.03) * smoothstep(.045,.085,side);
  vec3 front = mix(vec3(.018,.026,.05), vec3(.05,.05,.075), exp(-side*3.)) + u_accent*.035*smoothstep(.25,.0,abs(q.y));
  vec3 c = mix(sky, front, wall*.92);
  // Road: dark, with the light of the street end lying on it
  vec3 wet = vec3(.016,.024,.046) + vec3(.15,.085,.05)*exp(-pow(q.x*4.2/(1.+q.y*4.),2.))*exp(-q.y*2.6) + u_accent*.05*exp(-abs(q.x)*1.6);
  wet *= .8+.4*noise(vec2(q.x*9./(q.y+.12), q.y*60.));
  return mix(c, wet, smoothstep(-.005,.05,q.y));
}
vec3 train(vec2 p){
  vec3 c = mix(vec3(.018,.05,.075), vec3(.10,.20,.21), smoothstep(-.1,.56,p.y));
  c += vec3(.05,.08,.07)*smoothstep(.45,.75,fbm(vec2(p.x*1.6+u_t*.008,p.y*4.)));
  c = mix(c, vec3(.045,.10,.115), smoothstep(-.02,.02,p.y-.52+ridge(p.x*2.+u_t*.012,3.)*.12));
  c = mix(c, vec3(.022,.052,.055), smoothstep(-.015,.015,p.y-.60+ridge(p.x*4.+u_t*.06,11.)*.09));
  // Fields and water take turns below the line of trees
  float pond = smoothstep(.5,.7,noise(vec2(p.x*1.1+u_t*.05,5.)))*smoothstep(.62,.68,p.y);
  c = mix(c, vec3(.07,.15,.165), pond*.8);
  return mix(c, vec3(.010,.022,.022), smoothstep(-.03,.03,p.y-.90+ridge(p.x*3.+u_t*.22,23.)*.08));
}
vec3 harbour(vec2 p){
  vec3 c = mix(vec3(.010,.026,.075), vec3(.055,.14,.23), smoothstep(-.1,.5,p.y));
  float d = far(p-vec2(-.42,.17));
  c += vec3(.62,.70,.78)*smoothstep(.052,.040,d) + vec3(.11,.15,.20)*exp(-d*d*26.);
  float cl = fbm(vec2(p.x*1.5-u_t*.012,p.y*5.+2.));
  c = mix(c, c*.55+vec3(.03,.05,.08), smoothstep(.45,.7,cl)*smoothstep(.5,.1,p.y));
  c = mix(c, vec3(.012,.026,.045), smoothstep(-.012,.012,p.y-.49+ridge(p.x*2.2,31.)*.07));
  // The beam of a lighthouse comes round
  vec2 b = p-vec2(.72,.44); float an = u_t*.35;
  float beam = max(0.,cos(an))*exp(-abs(b.y+.05*b.x)*22.)*step(b.x,0.)*smoothstep(-1.4,0.,b.x) + pow(max(0.,sin(an)),18.)*exp(-dot(b,b)*50.)*1.6;
  c += vec3(.34,.38,.34)*beam;
  float sea = smoothstep(-.004,.008,p.y-.505);
  vec3 w = mix(vec3(.030,.095,.150), vec3(.008,.028,.055), smoothstep(.5,1.,p.y));
  float rip = noise(vec2(p.x*7.,p.y*46.-u_t*.35));
  w += vec3(.26,.32,.36)*exp(-pow((p.x+.42)/(.05+(p.y-.5)*.35),2.))*smoothstep(.45,.8,rip)*.6;
  return mix(c, w*(.75+.5*rip), sea);
}
vec3 dusk(vec2 p){
  vec3 c = mix(vec3(.13,.10,.27), vec3(.46,.22,.34), smoothstep(-.05,.36,p.y));
  c = mix(c, vec3(.76,.38,.25), smoothstep(.30,.64,p.y));
  vec2 s = p-vec2(-.30,.565+.0008*mod(u_t,40.)); float d = far(s);
  c += vec3(.55,.34,.14)*exp(-d*d*13.) + vec3(.5,.4,.2)*smoothstep(.085,.070,d);
  float cl = fbm(vec2(p.x*1.3-u_t*.014,p.y*6.));
  c = mix(c, mix(vec3(.30,.16,.32), vec3(.95,.50,.36), smoothstep(.1,.6,p.y)), smoothstep(.48,.72,cl)*.6*smoothstep(.62,.4,p.y));
  c = mix(c, vec3(.36,.18,.27), smoothstep(-.02,.02,p.y-.63+ridge(p.x*1.6,41.)*.13));
  c = mix(c, vec3(.18,.10,.18), smoothstep(-.02,.02,p.y-.72+ridge(p.x*2.4,47.)*.10));
  return mix(c, vec3(.055,.035,.075), smoothstep(-.02,.03,p.y-.84+ridge(p.x*3.4,53.)*.09));
}
vec3 morning(vec2 p){
  vec3 c = mix(vec3(.13,.21,.24), vec3(.34,.38,.32), smoothstep(-.1,.52,p.y));
  vec2 s = p-vec2(.09,.2); c += vec3(.24,.19,.10)*exp(-dot(s,s)*11.);
  // Shafts of light through the trees
  float ray = noise(vec2((p.x-.09)/(p.y+.35)*3.4+u_t*.02,1.));
  c += vec3(.12,.10,.05)*smoothstep(.5,.85,ray)*smoothstep(.9,.1,p.y);
  float crown = smoothstep(.30,.72,abs(p.x)-.10*sin(p.y*7.+1.)+(noise(p*5.+vec2(u_t*.04,0.))-.5)*.34 + (.16-p.y)*.35);
  c = mix(c, mix(vec3(.040,.095,.078), vec3(.10,.165,.095), noise(p*7.+u_t*.05)), crown*.92);
  c = mix(c, vec3(.095,.165,.105), smoothstep(-.02,.03,p.y-.60+ridge(p.x*2.,61.)*.05));
  float path = smoothstep(1.,.75,abs(p.x-.06*sin(p.y*6.))/(.03+(p.y-.56)*.75))*step(.57,p.y);
  return mix(c, vec3(.24,.27,.24)*(.8+.35*noise(vec2(p.x*8.,p.y*30.))), path);
}
vec3 fair(vec2 p){
  vec3 c = mix(vec3(.030,.018,.090), vec3(.19,.085,.25), smoothstep(-.05,.62,p.y));
  c += vec3(.10,.04,.09)*smoothstep(.45,.75,fbm(vec2(p.x*1.4+u_t*.01,p.y*3.)))*smoothstep(.7,.2,p.y);
  c = mix(c, vec3(.045,.022,.075), smoothstep(-.012,.012,p.y-.68+ridge(p.x*3.,71.)*.07));
  // Striped tents
  for(int i=0;i<4;i++){
    float x = -.72+float(i)*.46; vec2 q = vec2(p.x-x, p.y-.60);
    float roof = step(0.,q.y)*step(q.y,.10)*smoothstep(.012,-.012,abs(q.x)-q.y*1.35);
    vec3 a = i%2==0 ? vec3(.42,.12,.20) : u_accent*.32+.03;
    c = mix(c, mix(a, vec3(.42,.34,.32), step(.5,fract(atan(q.x,q.y+.02)*2.6))), roof*.85);
    c = mix(c, vec3(.30,.17,.09), step(.10,q.y)*step(q.y,.2)*smoothstep(.13,.09,abs(q.x))*.45);
  }
  vec3 g = vec3(.035,.02,.06) + (vec3(.20,.10,.07)+u_accent*.06)*noise(vec2(p.x*6.,p.y*34.))*exp(-(p.y-.8)*5.);
  return mix(c, g, smoothstep(-.005,.02,p.y-.80));
}
void main(){
  vec2 p = vec2((v_uv.x-.57)*max(u_aspect,1.), v_uv.y);
  vec3 c = u_view==0 ? street(p) : u_view==1 ? train(p) : u_view==2 ? harbour(p) : u_view==3 ? dusk(p) : u_view==4 ? morning(p) : fair(p);
  o = vec4(c*u_gain,1.);
}`;

const LIGHT_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_p;
layout(location=1) in vec4 a_box; layout(location=2) in vec4 a_col;
uniform float u_aspect, u_gain;
out vec2 v_p; out vec4 v_col; out float v_long;
void main(){
  v_p = a_p; v_col = vec4(a_col.rgb, a_col.a*u_gain); v_long = a_box.w/a_box.z;
  vec2 c = a_box.xy + a_p*vec2(a_box.z/u_aspect, a_box.w);
  gl_Position = vec4(c.x*2.-1., 1.-c.y*2., 0., 1.);
}`;
const LIGHT_FS = `#version 300 es
precision highp float;
in vec2 v_p; in vec4 v_col; in float v_long; out vec4 o;
void main(){
  float d = length(v_p);
  float disc = smoothstep(1.,.9,d)*(.62+.38*smoothstep(.45,.95,d));
  float smear = exp(-dot(v_p,v_p)*3.2)*smoothstep(1.,.7,d);
  float a = v_long>1.5 ? smear : disc;
  // The middle of a lamp burns out towards white
  vec3 c = mix(v_col.rgb, vec3(1.), .22*smoothstep(.8,.0,d)*v_col.a);
  o = vec4(c*a*v_col.a, 1.);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o; uniform sampler2D u_tex; uniform vec2 u_step;
void main(){
  vec2 uv = vec2(v_uv.x,1.-v_uv.y); vec4 s = vec4(0.); float w=0.;
  for(int i=-6;i<=6;i++){ float g=exp(-float(i*i)/14.); s+=texture(u_tex,uv+u_step*float(i))*g; w+=g; }
  o = s/w;
}`;

const SEG_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_p;
layout(location=1) in vec4 a_ab; layout(location=2) in vec4 a_rt; layout(location=3) in vec2 a_sc;
uniform vec2 u_size; uniform float u_now; uniform float u_clear;
out vec2 v_pos; flat out vec4 v_ab; flat out vec2 v_r; flat out float v_s; flat out float v_ch;
void main(){
  float f = clamp((u_now-a_rt.z)/max(a_rt.w-a_rt.z,1e-4),0.,1.);
  vec2 b = mix(a_ab.xy,a_ab.zw,f);
  float rb = mix(a_rt.x,a_rt.y,f);
  float reach = max(a_rt.x,rb)*2.+1.;
  vec2 lo = min(a_ab.xy,b)-reach, hi = max(a_ab.xy,b)+reach;
  v_pos = mix(lo,hi,a_p*.5+.5);
  v_ab = vec4(a_ab.xy,b); v_r = vec2(a_rt.x,rb); v_s = a_sc.x*u_clear; v_ch = a_sc.y;
  vec2 c = v_pos/u_size;
  gl_Position = u_now<=a_rt.z ? vec4(2.,2.,2.,1.) : vec4(c.x*2.-1.,1.-c.y*2.,0.,1.);
}`;
/** 1 on the finger's path, .5 at its edge, 0 one finger width away. Joined with MAX, so strokes melt together. */
const SEG_FS = `#version 300 es
precision highp float;
in vec2 v_pos; flat in vec4 v_ab; flat in vec2 v_r; flat in float v_s; flat in float v_ch; out vec4 o;
void main(){
  vec2 d = v_ab.zw-v_ab.xy; float l = dot(d,d);
  float t = l>1e-6 ? clamp(dot(v_pos-v_ab.xy,d)/l,0.,1.) : 0.;
  float k = 1.-distance(v_pos,v_ab.xy+d*t)/(2.*mix(v_r.x,v_r.y,t));
  k = max(k,0.)*v_s;
  o = v_ch<.5 ? vec4(k,0.,0.,1.) : v_ch<1.5 ? vec4(0.,k,0.,1.) : vec4(0.,0.,k,1.);
}`;

const GLYPH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_p;
uniform vec2 u_size; uniform vec2 u_at; uniform vec4 u_m; uniform float u_span;
out vec2 v_t;
void main(){
  vec2 p = a_p*.5*u_span, c = (u_at + u_m.xy*p.x + u_m.zw*p.y)/u_size;
  v_t = a_p*.5+.5;
  gl_Position = vec4(c.x*2.-1.,1.-c.y*2.,0.,1.);
}`;
/** The same scale as the strokes: .5 at the edge of the letterform. A part opens from its middle as the finger passes. */
const GLYPH_FS = `#version 300 es
precision highp float;
in vec2 v_t; uniform sampler2D u_tex; uniform float u_done, u_soft, u_clear; out vec4 o;
void main(){
  vec2 g = texture(u_tex,v_t).rg;
  o = vec4(g.r*smoothstep(g.g-u_soft*.35,g.g+u_soft,u_done)*u_clear,0.,0.,1.);
}`;

const DROP_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 a_p;
layout(location=1) in vec4 a_d; layout(location=2) in vec2 a_e;
uniform vec2 u_size;
out vec2 v_p; flat out vec3 v_k; flat out float v_a;
void main(){
  v_p = a_p*1.15; v_k = vec3(a_d.w,a_e.x,a_d.z); v_a = a_e.y;
  vec2 c = (a_d.xy + v_p*a_d.z*vec2(1.,1.+a_d.w*.9) - vec2(0.,a_d.z*a_d.w*.45))/u_size;
  gl_Position = vec4(c.x*2.-1.,1.-c.y*2.,0.,1.);
}`;
/** rg: how the drop bends the view, b: height of the water, a: cover */
const DROP_FS = `#version 300 es
precision highp float;
in vec2 v_p; flat in vec3 v_k; flat in float v_a; out vec4 o;
void main(){
  vec2 p = v_p;
  // Running drops are narrow on top, resting ones have an uneven outline
  p.x /= 1.-v_k.x*.42*smoothstep(.35,-1.,p.y);
  float an = atan(p.y,p.x), s = v_k.y*6.283;
  float wob = 1. + (1.-min(v_k.x,1.))*(.075*sin(an*2.+s)+.05*sin(an*3.+s*2.7)+.03*sin(an*5.-s));
  p /= wob;
  float d = length(p), px = 1.3/max(v_k.z,1.);
  float a = smoothstep(1.+px*.5,1.-px,d)*v_a;
  if(a<.004) discard;
  float h = sqrt(max(0.,1.-min(d,1.)*min(d,1.)));
  vec2 n = p*(.42+.58*d*d);
  o = vec4((n*.5+.5)*a, h*a, a);
}`;

/** The outer face of the glass: the view with the rain on it. a: how much of a spot is under a drop */
const OUTSIDE_FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_street, u_blur, u_wipe, u_beads, u_drops;
uniform vec2 u_size; uniform float u_lamp; uniform vec3 u_tint;
${NOISE}
#define AT(t,p) texture(t, vec2((p).x,1.-(p).y))
vec3 street(vec2 p){ return AT(u_street,clamp(p,vec2(.002),vec2(.998))).rgb*u_lamp; }
void main(){
  vec2 uv = v_uv, q = uv*u_size/min(u_size.x,u_size.y);
  // A drop that ran down took the small ones with it and left a film that bends the view a little
  float track = smoothstep(.30,.62,AT(u_wipe,uv).b+(noise(q*vec2(95.,34.))-.5)*.24);
  vec2 bend = (vec2(noise(q*vec2(26.,9.)),noise(q*vec2(26.,9.)+31.))-.5)*track*vec2(.030,.012);
  vec3 col = street(uv+bend)*(1.+.16*track);
  vec4 b = AT(u_beads,uv)*(1.-track);
  vec4 r = AT(u_drops,uv);
  vec4 d = r + b*(1.-r.a);
  if(d.a>.004){
    vec2 n = (d.rg/d.a)*2.-1.; float hgt = d.b/d.a;
    // A drop is a tiny lens: the whole view stands in it upside down
    vec2 look = vec2(mix(uv.x,.57,.35), mix(uv.y,.46,.45)) - n*vec2(.30,.46);
    vec3 c = street(look)*1.25 + AT(u_blur,clamp(look,vec2(.01),vec2(.99))).rgb*u_lamp*.9 + u_tint*(.14+.20*smoothstep(-.3,.9,n.y));
    float rim = 1.-hgt;
    c *= 1.-.62*smoothstep(.50,1.,rim)*(.55+.45*smoothstep(.4,-.6,n.y));
    c += (u_tint*.6+.4)*.34*smoothstep(.55,.92,length(n))*max(0.,dot(normalize(n+1e-4),normalize(vec2(.25,1.))))*smoothstep(1.02,.8,length(n));
    c += vec3(.95,.98,1.)*smoothstep(.22,.04,distance(n,vec2(-.22,-.36)))*.7;
    col = mix(col,c,d.a);
  }
  o = vec4(col,max(d.a,track*.20));
}`;

/** The inner face: breath on the glass, opened by the finger. Everything outside is seen through it. */
const SCENE_FS = `#version 300 es
precision highp float;
in vec2 v_uv; out vec4 o;
uniform sampler2D u_outside, u_near, u_blur, u_wipe;
uniform vec2 u_size; uniform vec2 u_px; uniform float u_fog, u_lamp, u_clearBg; uniform vec3 u_tint; uniform vec4 u_breath;
${NOISE}
#define AT(t,p) texture(t, vec2((p).x,1.-(p).y))
const vec3 LUM = vec3(.3,.55,.15);
void main(){
  vec2 uv = v_uv, pos = uv*u_size, e = u_px;
  float unit = min(u_size.x,u_size.y);
  vec2 q = pos/unit;
  // ---- how much breath is left here
  vec2 w = AT(u_wipe,uv).rg;
  float grit = noise(q*210.), wave = fbm(q*5.+3.);
  float f = w.r + (noise(q*70.)-.5)*.05*step(.02,w.r);
  float open = smoothstep(.45,.55,f);
  float track = smoothstep(.34,.62,w.g+(noise(q*vec2(95.,34.))-.5)*.2);
  // Thinner towards the corners, where the room does not breathe on it
  vec2 m = (uv-vec2(.5,.47))*vec2(1.,1.08);
  float density = .80 + .20*(wave-.5) - .34*smoothstep(.34,.66,length(m)+(wave-.5)*.22);
  float br = u_breath.w*exp(-dot((pos-u_breath.xy)/u_breath.z,(pos-u_breath.xy)/u_breath.z));
  density = clamp(density*u_fog + br*.16, 0., .97);
  float streaks = noise(vec2(q.x*64.,q.y*7.))*.5+noise(q*150.)*.5;
  float fog = density*(1.-open*(.97-.08*streaks))*(1.-track*(.66-.30*streaks));
  // ---- the view through it: sharp where the glass is bare, soft behind the breath, rain and all
  vec4 out0 = AT(u_outside,uv), out1 = AT(u_near,uv);
  float bare = max(max(open,track*.8),smoothstep(.66,.44,density)*.35);
  // Water on the other side is a lens: it still shows through the breath, softly
  float wet = smoothstep(.06,.75,out1.a);
  fog *= 1.-.74*wet*(1.-open);
  vec3 soft = AT(u_blur,uv).rgb*u_lamp;
  float lum = dot(soft,LUM);
  // Fine droplets scatter the light behind them: bright where a lamp stands, pale elsewhere
  vec3 glow = soft/(1.+.55*max(0.,max(soft.r,max(soft.g,soft.b))-.35));
  vec3 mist = glow*1.25 + u_tint*(.46+.24*(wave-.5)+.28*lum + .08*(uv.y-.5));
  mist *= .955 + .09*grit;
  mist += u_tint*.10*br;
  vec3 sharp = out0.rgb;
  sharp *= .92/max(.92,max(sharp.r,max(sharp.g,sharp.b))*1.15);
  // The word is where the breath is not: keep it clearly darker than the mist, unless a lamp stands in it
  float ls = dot(sharp,LUM)+1e-3, lm = dot(mist,LUM);
  float ratio = ls/lm;
  sharp *= mix(1., .36/max(ratio,.36), 1.-smoothstep(1.35,2.1,ratio));
  sharp *= mix(1.,1.25,smoothstep(1.5,2.4,ratio));
  vec3 col = mix(mix(out1.rgb,sharp,bare), mist, fog);
  // ---- water pushed aside by the finger
  float band = smoothstep(.27,.44,w.r)*(1.-smoothstep(.46,.60,w.r));
  vec2 g = vec2(AT(u_wipe,uv+vec2(e.x*1.5,0.)).r-AT(u_wipe,uv-vec2(e.x*1.5,0.)).r,
                AT(u_wipe,uv+vec2(0.,e.y*1.5)).r-AT(u_wipe,uv-vec2(0.,e.y*1.5)).r);
  float gl = length(g);
  // Over a bright lamp the edge of the stroke turns dark, so the word never dissolves in light
  col *= 1.-.55*band*smoothstep(.35,.8,dot(soft,vec3(.33)));
  if(band>.01 && gl>1e-4){
    vec2 n = g/gl; float lump = .45+.75*noise(q*vec2(46.,46.));
    float lit = dot(n,normalize(vec2(.45,.9)));
    vec3 bent = AT(u_near,clamp(uv + n*vec2(u_size.y/u_size.x,1.)*.05,vec2(.002),vec2(.998))).rgb;
    col = mix(col, bent*1.15+u_tint*.10, band*.42*lump);
    col += (u_tint*.7+.35)*band*lump*(.55*max(0.,lit)*max(0.,lit)+.08);
    col *= 1.-band*.30*max(0.,-lit)*lump;
  }
  float a = 1.;
  if(u_clearBg>.5){
    // Over the user's own picture only the breath and the water are drawn; strokes open onto that picture
    float cover = mix(out1.a*.7, out0.a, bare)*.62;
    float ridge = band*(.45+.45*noise(q*46.));
    a = max(max(fog*.66,ridge),max(open*.46,cover));
    vec3 pale = mix(u_tint*1.1+.16, vec3(.02,.04,.09), open*(1.-ridge));
    pale = mix(pale,vec3(.96,.98,1.),ridge*.8);
    col = mix(pale, mix(out1.rgb,out0.rgb,bare)*.8+u_tint*.30, cover*(1.-ridge));
  } else {
    vec2 c = uv-.5; col *= 1.-dot(c,c)*.5;
    // The lintel keeps the top of the pane in the shade, also on a bright morning
    col *= mix(.68,1.,smoothstep(.0,.17,uv.y));
    col += (hash(pos)-.5)/255.;
  }
  o = vec4(clamp(col,0.,1.)*a,a);
}`;

interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

export class MistWindowRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private programs: Record<string, { p: WebGLProgram; u: Map<string, WebGLUniformLocation | null> }> = {};
  private quad: WebGLBuffer;
  private buffers = new Map<string, { vao: WebGLVertexArrayObject; buf: WebGLBuffer; data: Float32Array | null }>();
  private targets = new Map<string, Target>();
  private glyphs = new Map<GlyphField, WebGLTexture>();
  private beadsKey = '';
  lost = false;

  /** Returns null where WebGL2 is missing, the caller then draws the plain version. */
  static create(): MistWindowRenderer | null {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) return null;
    try {
      return new MistWindowRenderer(canvas, gl);
    } catch {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext) {
    this.canvas = canvas;
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', this.onLost);
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.program('plate', QUAD, PLATE_FS);
    this.program('light', LIGHT_VS, LIGHT_FS);
    this.program('blur', QUAD, BLUR_FS);
    this.program('segment', SEG_VS, SEG_FS);
    this.program('glyph', GLYPH_VS, GLYPH_FS);
    this.program('drop', DROP_VS, DROP_FS);
    this.program('outside', QUAD, OUTSIDE_FS);
    this.program('scene', QUAD, SCENE_FS);
  }

  private glyph(field: GlyphField): WebGLTexture {
    const gl = this.gl;
    let tex = this.glyphs.get(field);
    if (tex) return tex;
    if (this.glyphs.size >= 160) {
      const [old, gone] = this.glyphs.entries().next().value!;
      gl.deleteTexture(gone);
      this.glyphs.delete(old);
    }
    tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, field.n, field.n, 0, gl.RG, gl.UNSIGNED_BYTE, field.data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.glyphs.set(field, tex);
    return tex;
  }

  private onLost = (ev: Event) => {
    ev.preventDefault();
    this.lost = true;
  };

  private program(name: string, vs: string, fs: string) {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${name}: ${gl.getShaderInfoLog(s) ?? 'shader'}`);
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${name}: ${gl.getProgramInfoLog(p) ?? 'link'}`);
    this.programs[name] = { p, u: new Map() };
  }

  private use(name: string): (u: string) => WebGLUniformLocation | null {
    const prog = this.programs[name];
    this.gl.useProgram(prog.p);
    return (u) => {
      if (!prog.u.has(u)) prog.u.set(u, this.gl.getUniformLocation(prog.p, u));
      return prog.u.get(u) ?? null;
    };
  }

  private target(name: string, w: number, h: number): Target {
    const gl = this.gl;
    const old = this.targets.get(name);
    if (old && old.w === w && old.h === h) return old;
    if (old) {
      gl.deleteTexture(old.tex);
      gl.deleteFramebuffer(old.fbo);
    }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const t = { tex, fbo, w, h };
    this.targets.set(name, t);
    return t;
  }

  private into(t: Target | null, clear = true) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : this.canvas.width, t ? t.h : this.canvas.height);
    if (clear) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  /** One vertex array per instance layout; `key` keeps finger strokes on the card instead of sending them every frame. */
  private instances(key: string, sizes: readonly number[], data: Float32Array, floats: number, keep: boolean) {
    const gl = this.gl;
    let b = this.buffers.get(key);
    if (!b) {
      b = { vao: gl.createVertexArray()!, buf: gl.createBuffer()!, data: null };
      this.buffers.set(key, b);
      gl.bindVertexArray(b.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
      const stride = sizes.reduce((s, n) => s + n, 0) * 4;
      let off = 0;
      sizes.forEach((n, i) => {
        gl.enableVertexAttribArray(i + 1);
        gl.vertexAttribPointer(i + 1, n, gl.FLOAT, false, stride, off);
        gl.vertexAttribDivisor(i + 1, 1);
        off += n * 4;
      });
    }
    gl.bindVertexArray(b.vao);
    if (!keep || b.data !== data) {
      gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
      gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, floats), keep ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW);
      b.data = data;
    }
  }

  private fill() {
    this.instances('quad', [], new Float32Array(1), 1, true);
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
  }

  private bind(unit: number, loc: WebGLUniformLocation | null, t: Target) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, t.tex);
    this.gl.uniform1i(loc, unit);
  }

  private drawDrops(t: Target, data: Float32Array, count: number, f: MistFrame) {
    const gl = this.gl;
    this.into(t);
    if (count === 0) return;
    const u = this.use('drop');
    gl.uniform2f(u('u_size'), f.w, f.h);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.instances('drops', [4, 2], data, count * DROP_FLOATS, false);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.disable(gl.BLEND);
  }

  /**
   * @param pw canvas width in device pixels
   * @param beads droplets that never move, drawn again only when `beadsKey` changes
   */
  render(f: MistFrame, pw: number, ph: number, beadsKey: string, beads: () => { data: Float32Array; count: number }): void {
    const gl = this.gl;
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    const aspect = f.w / f.h;
    const [ar, ag, ab] = f.accent;
    gl.disable(gl.BLEND);

    // Out of focus anyway, so a small picture is enough
    const sh = Math.min(540, Math.max(240, Math.round(ph * 0.6)));
    const sw = Math.max(16, Math.round(sh * aspect));
    const street = this.target('street', sw, sh);
    this.into(street);
    let u: ReturnType<MistWindowRenderer['use']>;
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    f.views.forEach((v, i) => {
      u = this.use('plate');
      gl.uniform1f(u('u_aspect'), aspect);
      gl.uniform1f(u('u_t'), f.timeSec);
      gl.uniform1f(u('u_gain'), v.gain);
      gl.uniform1i(u('u_view'), VIEWS.indexOf(v.kind));
      gl.uniform3f(u('u_accent'), ar, ag, ab);
      this.fill();
      if (v.lightCount === 0) return;
      u = this.use('light');
      gl.uniform1f(u('u_aspect'), aspect);
      gl.uniform1f(u('u_gain'), v.gain);
      this.instances(`lights${i}`, [4, 4], v.lights, v.lightCount * LIGHT_FLOATS, false);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, v.lightCount);
    });
    gl.disable(gl.BLEND);

    const bh = 96;
    const bw = Math.max(8, Math.round(bh * aspect));
    const half = this.target('half', bw, bh);
    const blur = this.target('blur', bw, bh);
    const pass = (from: Target, to: Target, x: number, y: number) => {
      this.into(to);
      const ub = this.use('blur');
      this.bind(0, ub('u_tex'), from);
      gl.uniform2f(ub('u_step'), x, y);
      this.fill();
    };
    pass(street, half, 0.9 / bw, 0);
    pass(half, blur, 0, 0.9 / bh);
    pass(blur, half, 1.3 / bw, 0);
    pass(half, blur, 0, 1.3 / bh);

    const wipe = this.target('wipe', pw, ph);
    this.into(wipe);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    u = this.use('glyph');
    gl.uniform2f(u('u_size'), f.w, f.h);
    for (const line of f.lines) {
      gl.uniform1f(u('u_clear'), line.clear);
      for (const mark of line.marks) {
        if (line.nowSec <= mark.t0 || line.clear <= 0.01) continue;
        const long = Math.max(1e-3, mark.t1 - mark.t0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.glyph(mark.field));
        gl.uniform1i(u('u_tex'), 0);
        gl.uniform1f(u('u_done'), (line.nowSec - mark.t0) / long);
        gl.uniform1f(u('u_soft'), 0.05 / long);
        gl.uniform1f(u('u_span'), mark.field.span);
        gl.uniform2f(u('u_at'), mark.m[0], mark.m[1]);
        gl.uniform4f(u('u_m'), mark.m[2], mark.m[3], mark.m[4], mark.m[5]);
        this.fill();
      }
    }
    if (f.trailCount > 0) {
      u = this.use('segment');
      gl.uniform2f(u('u_size'), f.w, f.h);
      gl.uniform1f(u('u_now'), 1);
      gl.uniform1f(u('u_clear'), 1);
      this.instances('trails', [4, 4, 2], f.trails, f.trailCount * SEGMENT_FLOATS, false);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.trailCount);
    }
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);

    const still = this.target('beads', pw, ph);
    const key = `${beadsKey}|${pw}x${ph}`;
    if (key !== this.beadsKey) {
      this.beadsKey = key;
      const b = beads();
      this.drawDrops(still, b.data, b.count, f);
    }
    const moving = this.target('drops', pw, ph);
    this.drawDrops(moving, f.drops, f.dropCount, f);

    const outside = this.target('outside', pw, ph);
    this.into(outside);
    u = this.use('outside');
    this.bind(0, u('u_street'), street);
    this.bind(1, u('u_blur'), blur);
    this.bind(2, u('u_wipe'), wipe);
    this.bind(3, u('u_beads'), still);
    this.bind(4, u('u_drops'), moving);
    gl.uniform2f(u('u_size'), f.w, f.h);
    gl.uniform1f(u('u_lamp'), f.lamp);
    gl.uniform3f(u('u_tint'), ...f.tint);
    this.fill();
    // The same, as it looks behind the breath
    const nh = Math.max(2, Math.min(720, Math.round(ph * 0.66)));
    const nw = Math.max(2, Math.round(nh * aspect));
    const near = this.target('near', nw, nh);
    const nearHalf = this.target('nearHalf', nw, nh);
    pass(outside, nearHalf, 0.3 / nw, 0);
    pass(nearHalf, near, 0, 0.3 / nh);

    this.into(null);
    u = this.use('scene');
    this.bind(0, u('u_outside'), outside);
    this.bind(1, u('u_near'), near);
    this.bind(2, u('u_blur'), blur);
    this.bind(3, u('u_wipe'), wipe);
    gl.uniform2f(u('u_size'), f.w, f.h);
    gl.uniform2f(u('u_px'), 1 / pw, 1 / ph);
    gl.uniform1f(u('u_fog'), f.fog);
    gl.uniform1f(u('u_lamp'), f.lamp);
    gl.uniform1f(u('u_clearBg'), f.transparent ? 1 : 0);
    gl.uniform3f(u('u_tint'), ...f.tint);
    gl.uniform4f(u('u_breath'), f.breath[0], f.breath[1], f.breath[2], f.breath[3]);
    this.fill();
    gl.bindVertexArray(null);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    this.canvas.width = 1;
    this.canvas.height = 1;
  }
}
