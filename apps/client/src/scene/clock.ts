import * as THREE from 'three';

/**
 * A wall clock, made here because no kit has one: a cream face, a dark rim,
 * twelve marks and two hands showing the time it was drawn. Faces +z.
 */
const face = new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.8 });
const dark = new THREE.MeshStandardMaterial({ color: 0x4a2f1c, roughness: 0.6 });
const faceGeo = new THREE.CylinderGeometry(1, 1, 0.08, 28).rotateX(Math.PI / 2);
const rimGeo = new THREE.TorusGeometry(1, 0.11, 6, 28);
const markGeo = new THREE.BoxGeometry(0.07, 0.18, 0.05);
const handGeo = (len: number, w: number) => new THREE.BoxGeometry(w, len, 0.05).translate(0, len / 2 - 0.08, 0);
const hourGeo = handGeo(0.5, 0.11);
const minuteGeo = handGeo(0.78, 0.08);

export function makeClock(radius: number, now = new Date()): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(faceGeo, face), new THREE.Mesh(rimGeo, dark));
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(markGeo, dark);
    const a = (i / 12) * Math.PI * 2;
    m.position.set(Math.sin(a) * 0.78, Math.cos(a) * 0.78, 0.05);
    m.rotation.z = -a;
    g.add(m);
  }
  const minutes = now.getHours() * 60 + now.getMinutes();
  const hour = new THREE.Mesh(hourGeo, dark);
  hour.rotation.z = -((minutes % 720) / 720) * Math.PI * 2;
  hour.position.z = 0.07;
  const minute = new THREE.Mesh(minuteGeo, dark);
  minute.rotation.z = -((minutes % 60) / 60) * Math.PI * 2;
  minute.position.z = 0.09;
  g.add(hour, minute);
  g.scale.setScalar(radius);
  g.traverse((o) => { o.castShadow = true; });
  return g;
}
