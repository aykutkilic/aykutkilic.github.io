// Shared by the physical asphalt and the reflection mask. Sample in metres
// so patches stay attached to the track on hills and around the lap seam.
export const WATER_FILM = `
  float filmHash(vec2 p) {
    vec3 a = fract(p.xyx * vec3(.1031,.1030,.0973));
    a += dot(a, a.yzx + 33.33);
    return fract((a.x + a.y) * a.z);
  }
  float filmNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(filmHash(i), filmHash(i+vec2(1,0)), f.x),
               mix(filmHash(i+vec2(0,1)), filmHash(i+1.), f.x), f.y);
  }
  float film(vec2 p, float wet) {
    float hollows = .68*filmNoise(p*.31) + .23*filmNoise(p*1.2) + .09*filmNoise(p*4.);
    return smoothstep(.72,.88,hollows + wet*.30) * smoothstep(.22,.85,wet);
  }
`;

// Only the visible road ribbon receives reflections. Reuse its interpolated
// normals (including bank and grade), rejecting fragments behind the cars.
export const MASK_VERTEX = `
  varying vec3 vN;
  varying vec2 vGround;
  void main() {
    vGround = position.xz;
    vN = normalMatrix * normal;
    gl_Position = projectionMatrix * (modelViewMatrix * vec4(position,1.));
  }`;
export const MASK_FRAGMENT = `
  uniform sampler2D depthMap;
  uniform vec2 pixel;
  uniform float wet;
  varying vec3 vN;
  varying vec2 vGround;
  ${WATER_FILM}
  void main() {
    float z = texture2D(depthMap,gl_FragCoord.xy*pixel).r;
    // MSAA resolves depth at a subsample, the mask runs at the pixel centre.
    if (abs(gl_FragCoord.z-z) > .000001 + .65*fwidth(gl_FragCoord.z)) discard;
    vec3 n = normalize(vN);
    if(n.y < 0.) n = -n;
    gl_FragColor = vec4(n*.5+.5, .17 + .83*film(vGround,wet));
  }`;

// One diffuse bounce from nearby visible surfaces, plus a reflected ray
// through the camera depth buffer. Misses keep the sky-lit PBR result.
export const INDIRECT = `
  uniform sampler2D tRoad;
  uniform vec2 proj;
  uniform float wet, floodlit;
  vec3 viewAt(vec2 uv) {
    return vec3((uv*2.-1.)/proj,-1.)*dist(uv);
  }
  vec3 bounce(vec3 p, vec3 n, vec3 albedo) {
    vec3 light = vec3(0.);
    vec2 dir = vec2(.83,.56);
    for(int i=0;i<8;i++) {
      vec2 uv = vUv + dir*proj*(.16+.18*float(i))/max(1.,-p.z);
      dir = mat2(-.737,.676,-.676,-.737)*dir;
      vec3 toLight = viewAt(uv)-p;
      float d2 = dot(toLight,toLight);
      float facing = max(0.,dot(n,toLight)*inversesqrt(.0001+d2)-.04);
      light += lin(texture2D(tMap,uv).rgb) * facing * max(0.,1.-d2*.055)/(1.+d2*.45);
    }
    return sqrt(albedo)*light*.16;
  }
  vec3 reflectRoad(vec3 p, vec3 color) {
    vec4 mask = texture2D(tRoad,vUv);
    if(mask.a < .1 || mask.g < .5) return color;
    vec3 n = normalize(mask.rgb*2.-1.);
    vec3 eye = normalize(p), ray = reflect(eye,n);
    float grazing = pow(1.-clamp(abs(dot(n,eye)),0.,1.), 3.);
    vec3 origin = p + n*.035;
    float last = .04;
    for(int i=1;i<=32;i++) {
      float t = .08*float(i)+.045*float(i*i);
      vec3 q = origin + ray*t;
      if(q.z >= -.1) break;
      vec2 uv = .5-.5*proj*q.xy/q.z;
      if(any(lessThan(uv,vec2(.001))) || any(greaterThan(uv,vec2(.999)))) break;
      float delta = -q.z-dist(uv);
      if(delta > 0. && delta < .45 + (t-last)*1.8) {
        for(int j=0;j<4;j++) {
          float mid = .5*(last+t);
          q = origin + ray*mid;
          vec2 testUv = .5-.5*proj*q.xy/q.z;
          if(-q.z > dist(testUv)) { t = mid; uv = testUv; } else last = mid;
        }
        vec2 edge = min(uv,1.-uv);
        float fade = smoothstep(0.,.06,min(edge.x,edge.y))*(1.-smoothstep(26.,48.,t));
        // (the floodlights' own panels are left out: what a wet road makes of them, night.js draws)
        fade *= 1.-floodlit*smoothstep(7.,10.,dot(q-p,n));
        vec3 hit = lin(texture2D(tMap,uv).rgb);
        return mix(color,hit,fade*wet*mask.a*(.32+.52*grazing));
      }
      last = t;
    }
    return color;
  }
`;
