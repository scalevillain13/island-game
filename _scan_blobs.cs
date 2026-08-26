using System;
using System.Collections.Generic;
using System.Drawing;

class ScanBlobs {
  static bool Opaque(Bitmap img, int x, int y) {
    if (x < 0 || y < 0 || x >= img.Width || y >= img.Height) return false;
    return img.GetPixel(x, y).A >= 16;
  }

  static void Scan(string path) {
    var img = new Bitmap(path);
    Console.WriteLine("==== " + path + " " + img.Width + "x" + img.Height + " ====");
    var visited = new bool[img.Width, img.Height];
    var blobs = new List<int[]>();

    for (int y = 0; y < img.Height; y++) {
      for (int x = 0; x < img.Width; x++) {
        if (visited[x, y] || !Opaque(img, x, y)) { visited[x, y] = true; continue; }
        var stack = new Stack<int[]>();
        stack.Push(new int[] { x, y });
        int minx = x, miny = y, maxx = x, maxy = y, count = 0;
        while (stack.Count > 0) {
          var p = stack.Pop();
          int px = p[0], py = p[1];
          if (px < 0 || py < 0 || px >= img.Width || py >= img.Height) continue;
          if (visited[px, py]) continue;
          visited[px, py] = true;
          if (!Opaque(img, px, py)) continue;
          count++;
          if (px < minx) minx = px;
          if (py < miny) miny = py;
          if (px > maxx) maxx = px;
          if (py > maxy) maxy = py;
          stack.Push(new int[] { px + 1, py });
          stack.Push(new int[] { px - 1, py });
          stack.Push(new int[] { px, py + 1 });
          stack.Push(new int[] { px, py - 1 });
        }
        if (count >= 20) {
          blobs.Add(new int[] { minx, miny, maxx - minx + 1, maxy - miny + 1, count });
        }
      }
    }
    blobs.Sort((a, b) => a[1] != b[1] ? a[1].CompareTo(b[1]) : a[0].CompareTo(b[0]));
    foreach (var b in blobs) {
      Console.WriteLine(string.Format("  blob x={0,3} y={1,3} w={2,3} h={3,3} px={4}", b[0], b[1], b[2], b[3], b[4]));
    }
    img.Dispose();
  }

  static void Main() {
    Scan(@"c:\Users\Honor\Desktop\island-game\Nature_MP_Trees.png");
    Scan(@"c:\Users\Honor\Desktop\island-game\Nature_MP_Rocks.png");
    Scan(@"c:\Users\Honor\Desktop\island-game\Nature_MP_Smaller_Plants.png");
    Scan(@"c:\Users\Honor\Desktop\island-game\Nature_MP_Stumps.png");
  }
}
