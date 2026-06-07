// hotspots-data.js
// ไฟล์กลาง: SETTINGS + HOTSPOTS ใช้ร่วมกันทุกหน้า

export const SETTINGS = {
  // ---------- Camera / Controls ----------
  camera: {
    fov: 50,
    zoom: 1.35,
    near: 0.4,
    far: 1000
  },
  controls: {
    lockHorizontal: true,     // ล็อกให้มองซ้าย-ขวาเท่านั้น
    rotateSpeed: -0.25,
    enableZoom: false,
    autoRotateSpeed: 0.4
  },

  // ---------- Hotspot Projection ----------
  hotspot: {
    yawOffset: 0,        // ถ้าทิศหน้า "เพี้ยน" ปรับได้ (องศา)
    invertYaw: false,    // กลับซ้าย-ขวา
    frontDotThreshold: 0.15, // คัดเฉพาะจุดที่อยู่ด้านหน้า camera
    showMarginPx: 60,    // เผื่อขอบจอ
  },

  // ---------- Panorama Geometry ----------
  // เลือกโหมด: "auto" | "sphere" | "cylinder"
  // auto = เดาจากสัดส่วนภาพ (2:1 จะ sphere)
  pano: {
    mode: "auto",

    // sphere settings
    sphere: {
      radius: 500,
      hotspotRadius: 420,   // ระยะที่ใช้วาง hotspot บนทรงกลม
      widthSegments: 128,
      heightSegments: 96
    },

    // cylinder settings
    cylinder: {
      radius: 260,
      height: 320,
      radialSegments: 192,
      hotspotRadius: 240     // ระยะที่ใช้วาง hotspot บนทรงกระบอก
    }
  }
};

// HOTSPOTS: key = index ห้อง (0=room1, 1=room2, ...)
export const HOTSPOTS = {
  "0": [
    { id: "hs-0-1", label: "ประตู", yaw: 0.91, pitch: 0, title: "ประตูทางเข้า", text: "รายละเอียด...", image: "info1.jpg", audio: "audio1.mp3" }
  ]
};