from pathlib import Path
import math, struct, zlib

res = Path("android/app/src/main/res")
if not res.is_dir():
    raise SystemExit("Android project missing")

def icon(path, n):
    data = bytearray()
    for y in range(n):
        data.append(0)
        for x in range(n):
            u, v = (x+.5)/n, (y+.5)/n
            r, g, b = 5, 10, 28

            top = .20 < v < .35 and .19 < u < .83
            stem = .33 < v < .79 and (
                .43-(v-.33)*.20 < u < .61-(v-.33)*.20
            )
            if top or stem:
                r, g, b = 10, int(225-105*v), 255

            dx, dy = u-.5, v-.49
            a = .9165*dx-.40*dy
            c = .40*dx+.9165*dy
            d = abs(math.sqrt((a/.46)**2+(c/.13)**2)-1)
            if d < .055:
                r, g, b = 80, 245, 255
            elif d < .11:
                r, g, b = 0, 95, 210

            data.extend((r,g,b,255))

    def chunk(t,d):
        return (
            struct.pack(">I",len(d))+t+d+
            struct.pack(">I",zlib.crc32(t+d)&0xffffffff)
        )

    out = b'\x89PNG\r\n\x1a\n'
    out += chunk(b'IHDR',struct.pack(">IIBBBBB",n,n,8,6,0,0,0))
    out += chunk(b'IDAT',zlib.compress(bytes(data),9))
    out += chunk(b'IEND',b'')
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(out)

for density, size in [
    ("mdpi",48),("hdpi",72),("xhdpi",96),
    ("xxhdpi",144),("xxxhdpi",192)
]:
    for name in ("ic_launcher","ic_launcher_round"):
        icon(res/f"mipmap-{density}"/f"{name}.png",size)

for name in ("ic_launcher.xml","ic_launcher_round.xml"):
    p = res/"mipmap-anydpi-v26"/name
    if p.exists():
        p.unlink()

print("TYPOON launcher icons installed.")
