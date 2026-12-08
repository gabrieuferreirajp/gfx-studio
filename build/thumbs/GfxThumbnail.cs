// Miniaturas no Explorador do Windows para os projetos do GFX Studio (.gfxs / .vectorstudio) e os arquivos .cdr.
// .gfxs: o GFX Studio grava no início do arquivo uma prévia em JPEG ("thumbnail": "data:image/jpeg;base64,...").
// .cdr (CorelDRAW X4 em diante): o arquivo é um ZIP que já traz a prévia em previews/thumbnail.png.
// Este provedor (IThumbnailProvider) só lê essa prévia e a entrega ao Windows. Sem prévia: o Windows mostra o ícone.
// Compilar: node scripts/build-thumbnail.mjs (csc do .NET Framework 4, que já vem no Windows).
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]
[assembly: System.Reflection.AssemblyTitle("GFX Studio - miniaturas")]

namespace GfxThumbnail
{
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("b824b49d-22ac-4161-ac8a-9916e8fa3f7f")]
    public interface IInitializeWithStream { void Initialize(IStream stream, uint mode); }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("e357fccd-a995-4576-b01f-234630154e96")]
    public interface IThumbnailProvider { void GetThumbnail(uint cx, out IntPtr bitmap, out uint alpha); }

    /// <summary>Stream somente leitura sobre o IStream que o Windows entrega (o ZIP precisa ir e voltar no arquivo).</summary>
    class ComStream : Stream
    {
        readonly IStream source;
        readonly long length;
        readonly IntPtr result = Marshal.AllocHGlobal(sizeof(long));
        public ComStream(IStream source)
        {
            this.source = source;
            System.Runtime.InteropServices.ComTypes.STATSTG stat;
            source.Stat(out stat, 1); // STATFLAG_NONAME
            length = stat.cbSize;
        }
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return length; } }
        public override long Position { get { return Seek(0, SeekOrigin.Current); } set { Seek(value, SeekOrigin.Begin); } }
        public override long Seek(long offset, SeekOrigin origin) { source.Seek(offset, (int)origin, result); return Marshal.ReadInt64(result); }
        public override int Read(byte[] buffer, int offset, int count)
        {
            byte[] target = offset == 0 ? buffer : new byte[count];
            Marshal.WriteInt32(result, 0);
            source.Read(target, count, result);
            int n = Marshal.ReadInt32(result);
            if (offset != 0 && n > 0) Buffer.BlockCopy(target, 0, buffer, offset, n);
            return n;
        }
        public override void Flush() { }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
        protected override void Dispose(bool disposing) { Marshal.FreeHGlobal(result); base.Dispose(disposing); }
    }

    [ComVisible(true), Guid("361a5dd4-1f6c-4336-9e32-cd4d9f01174c"), ClassInterface(ClassInterfaceType.None)]
    public class Provider : IInitializeWithStream, IThumbnailProvider
    {
        // A prévia do .gfxs fica no começo do arquivo; 2 MB bastam com folga.
        const int Limit = 2 * 1024 * 1024;
        byte[] preview;

        public void Initialize(IStream stream, uint mode)
        {
            try { using (var s = new ComStream(stream)) preview = Read(s); }
            finally { Marshal.ReleaseComObject(stream); }
        }

        /// <summary>Bytes da imagem de prévia do arquivo (.gfxs, .vectorstudio ou .cdr), ou null.</summary>
        public static byte[] Read(Stream stream)
        {
            var head = new byte[4];
            if (stream.Read(head, 0, 4) < 4) return null;
            stream.Seek(0, SeekOrigin.Begin);
            if (head[0] == 'P' && head[1] == 'K' && head[2] == 3 && head[3] == 4) return FromZip(stream);
            var buffer = new byte[Limit];
            int total = 0, n;
            while (total < Limit && (n = stream.Read(buffer, total, Math.Min(65536, Limit - total))) > 0) total += n;
            return Extract(buffer, total);
        }

        /// <summary>CDR do X4 em diante: previews/thumbnail.png dentro do ZIP.</summary>
        static byte[] FromZip(Stream stream)
        {
            try
            {
                using (var zip = new ZipArchive(stream, ZipArchiveMode.Read, true))
                {
                    var entry = zip.GetEntry("previews/thumbnail.png");
                    if (entry == null || entry.Length <= 0 || entry.Length > 64L * 1024 * 1024) return null;
                    using (var input = entry.Open())
                    using (var output = new MemoryStream((int)entry.Length))
                    {
                        input.CopyTo(output);
                        return output.ToArray();
                    }
                }
            }
            catch (InvalidDataException) { return null; }
        }

        /// <summary>Bytes da imagem gravada em "thumbnail" no começo do JSON, ou null.</summary>
        public static byte[] Extract(byte[] data, int count)
        {
            string text = Encoding.ASCII.GetString(data, 0, Math.Min(count, Limit));
            int key = text.IndexOf("\"thumbnail\":\"data:image/", StringComparison.Ordinal);
            if (key < 0 || key > 64) return null;
            int start = text.IndexOf(";base64,", key, StringComparison.Ordinal);
            if (start < 0) return null;
            start += 8;
            int end = text.IndexOf('"', start);
            if (end < 0) return null;
            try { return Convert.FromBase64String(text.Substring(start, end - start)); } catch (FormatException) { return null; }
        }

        /// <summary>Prévia já reduzida para caber em cx × cx, sobre fundo branco (usado também nos testes).</summary>
        public static Bitmap Render(byte[] bytes, uint cx)
        {
            using (var source = Image.FromStream(new MemoryStream(bytes)))
            {
                double k = Math.Min(1.0 * cx / source.Width, 1.0 * cx / source.Height);
                int w = Math.Max(1, (int)Math.Round(source.Width * k)), h = Math.Max(1, (int)Math.Round(source.Height * k));
                var result = new Bitmap(w, h, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
                using (var g = Graphics.FromImage(result))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.Clear(Color.White);
                    g.DrawImage(source, 0, 0, w, h);
                }
                return result;
            }
        }

        public void GetThumbnail(uint cx, out IntPtr bitmap, out uint alpha)
        {
            bitmap = IntPtr.Zero; alpha = 0;
            if (preview == null) throw new COMException("Sem prévia", unchecked((int)0x80004005));
            using (var result = Render(preview, cx)) bitmap = result.GetHbitmap();
            alpha = 1; // WTSAT_RGB: prévia opaca (fundo branco)
        }
    }
}
