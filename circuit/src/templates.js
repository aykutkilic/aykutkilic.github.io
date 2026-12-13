// Example circuits to start from ("use example for your circuit"). Shapes
// only – loosely in the style of famous tracks, scaled down to the plot.
// Each gives control points and, optionally, things to put next to it.

const ellipse = (rx, ry, n, cx = 0, cy = 0) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2;
  return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
});

export const TEMPLATES = {
  monza: {
    icon: '🏎️',
    pts: [
      [250, 250], [50, 250], [-150, 250], [-180, 250], [-196, 236], [-218, 244], [-238, 230],
      [-290, 180], [-318, 80], [-320, -20], [-312, -62], [-298, -76], [-304, -94], [-290, -110],
      [-268, -160], [-228, -192], [-182, -202], [-140, -232], [-60, -252], [40, -252],
      [80, -246], [102, -228], [126, -246], [152, -226], [220, -150], [268, -60],
      [302, 20], [322, 120], [312, 200], [284, 242],
    ],
    extras: [{ t: 'gantry', u: 0.5 }],
  },
  oval: { icon: '⭕', pts: ellipse(320, 170, 14) },
  eight: {
    icon: '♾️',
    pts: Array.from({ length: 22 }, (_, i) => {
      const a = (i / 22) * Math.PI * 2;
      return [Math.cos(a) * 320, Math.sin(a) * Math.cos(a) * 340];
    }),
  },
  street: {
    icon: '🏙️',
    pts: [
      [-260, 200], [120, 200], [180, 180], [200, 120], [160, 80], [60, 70], [30, 30], [60, -10],
      [240, -20], [290, -80], [260, -150], [180, -170], [100, -230], [20, -250], [-30, -220],
      [-20, -150], [-90, -120], [-200, -160], [-280, -120], [-300, -20], [-260, 40], [-300, 120],
    ],
    extras: [{ t: 'gantry', u: 0.08 }],
  },
  hotel: {
    icon: '🏨',
    pts: [
      [-300, 220], [200, 220], [280, 180], [300, 100], [260, 40], [150, 30], [120, -40],
      [170, -120], [250, -150], [260, -230], [180, -270], [-60, -270], [-200, -230], [-300, -150],
      [-340, 0], [-330, 140],
    ],
    // the hotel the track goes round (as in the sketch)
    props: [{ t: 'hotel', x: 205, y: -195, r: 0, s: 1 }],
  },
  // in the style of the sketch that started this game: a boot
  boot: {
    icon: '👢',
    pts: [
      [-260, -240], [-200, -250], [-150, -200], [-60, -40], [20, 70], [120, 110], [250, 120],
      [300, 160], [280, 220], [100, 230], [-120, 230], [-200, 200], [-220, 120], [-250, 20],
      [-300, -120], [-300, -200],
    ],
    props: [{ t: 'hotel', x: 230, y: -150, r: 0, s: 1 }],
  },
};
export const TEMPLATE_ORDER = ['monza', 'oval', 'eight', 'street', 'hotel', 'boot'];
