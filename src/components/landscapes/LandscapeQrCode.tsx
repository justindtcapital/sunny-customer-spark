import { useEffect, useState } from "react";
import { Copy, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

export function LandscapeQrCode({ url, title }: { url: string; title: string }) {
  const [dataUrl, setDataUrl] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (!url) return;
    void import("qrcode")
      .then((QRCode) => QRCode.toDataURL(url, { width: 240, margin: 2, errorCorrectionLevel: "M" }))
      .then((img) => {
        if (!cancelled) setDataUrl(img);
      })
      .catch((err) => console.error("[qr]", err));
    return () => {
      cancelled = true;
    };
  }, [url]);

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Landscape link copied");
    } catch {
      toast.error("Could not copy link");
    }
  };

  const downloadQr = () => {
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    const safe = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "landscape";
    a.download = `${safe}-qr.png`;
    a.click();
  };

  return (
    <div className="flex flex-col sm:flex-row items-center gap-4 rounded-lg border border-border bg-muted/30 p-4">
      <div className="h-40 w-40 shrink-0 rounded-md border border-border bg-background p-2 flex items-center justify-center">
        {dataUrl ? (
          <img src={dataUrl} alt={`QR code for ${title}`} className="h-full w-full object-contain" />
        ) : (
          <span className="text-xs text-muted-foreground">Generating QR…</span>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
        <p className="text-xs font-medium text-foreground">Shareable landscape link</p>
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="block text-xs text-primary underline break-all"
        >
          {url}
        </a>
        <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
          <Button size="sm" asChild>
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3.5 w-3.5 mr-1.5" /> Open landscape
            </a>
          </Button>
          <Button size="sm" variant="outline" onClick={() => void copyUrl()}>
            <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy URL
          </Button>
          <Button size="sm" variant="outline" disabled={!dataUrl} onClick={downloadQr}>
            <Download className="h-3.5 w-3.5 mr-1.5" /> Download QR
          </Button>
        </div>
      </div>
    </div>
  );
}