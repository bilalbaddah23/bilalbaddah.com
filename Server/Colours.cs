using System.Globalization;
using System.Text.RegularExpressions;

// Turns the two colours of a shop into a full set that is always readable.
static class Colours
{
    public static string? Clean(string? value)
    {
        var m = Regex.Match(value?.Trim() ?? "", "^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$");
        if (!m.Success) return null;
        var hex = m.Groups[1].Value.ToLowerInvariant();
        return "#" + (hex.Length == 3 ? string.Concat(hex.Select(c => $"{c}{c}")) : hex);
    }

    static double[] Rgb(string hex) => [.. Enumerable.Range(0, 3).Select(i => int.Parse(hex.AsSpan(1 + i * 2, 2), NumberStyles.HexNumber) / 255.0)];
    static double Linear(double c) => c <= .04045 ? c / 12.92 : Math.Pow((c + .055) / 1.055, 2.4);
    static double Gamma(double c) => c <= .0031308 ? 12.92 * c : 1.055 * Math.Pow(c, 1 / 2.4) - .055;

    static double Luminance(string hex)
    {
        var c = Rgb(hex);
        return .2126 * Linear(c[0]) + .7152 * Linear(c[1]) + .0722 * Linear(c[2]);
    }

    public static double Contrast(string a, string b)
    {
        double x = Luminance(a), y = Luminance(b);
        return (Math.Max(x, y) + .05) / (Math.Min(x, y) + .05);
    }

    public static (double L, double C, double H) ToOklch(string hex)
    {
        var c = Rgb(hex).Select(Linear).ToArray();
        var l = Math.Cbrt(.4122214708 * c[0] + .5363325363 * c[1] + .0514459929 * c[2]);
        var m = Math.Cbrt(.2119034982 * c[0] + .6806995451 * c[1] + .1073969566 * c[2]);
        var s = Math.Cbrt(.0883024619 * c[0] + .2817188376 * c[1] + .6299787005 * c[2]);
        double a = 1.9779984951 * l - 2.4285922050 * m + .4505937099 * s, b = .0259040371 * l + .7827717662 * m - .8086757660 * s;
        return (.2104542553 * l + .7936177850 * m - .0040720468 * s, Math.Sqrt(a * a + b * b), (Math.Atan2(b, a) * 180 / Math.PI + 360) % 360);
    }

    public static string FromOklch(double L, double C, double H)
    {
        L = Math.Clamp(L, 0, 1);
        for (; ; C *= .92)
        {
            double a = C * Math.Cos(H * Math.PI / 180), b = C * Math.Sin(H * Math.PI / 180);
            double l = Math.Pow(L + .3963377774 * a + .2158037573 * b, 3), m = Math.Pow(L - .1055613458 * a - .0638541728 * b, 3), s = Math.Pow(L - .0894841775 * a - 1.2914855480 * b, 3);
            double[] rgb = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.7076147010 * s];
            if (C > .002 && rgb.Any(c => c is < -.0005 or > 1.0005)) continue;
            return "#" + string.Concat(rgb.Select(c => ((int)Math.Round(Math.Clamp(Gamma(Math.Clamp(c, 0, 1)), 0, 1) * 255)).ToString("x2")));
        }
    }

    // Moves the lightness of a colour until text in it is readable on the background.
    static string Readable(string colour, string background, double wanted)
    {
        var (l, c, h) = ToOklch(colour);
        var step = Luminance(background) > .3 ? -.015 : .015;
        for (; l is > .05 and < .99 && Contrast(colour, background) < wanted; l += step) colour = FromOklch(l + step, c, h);
        return colour;
    }

    // "--name:value" pairs for the style attribute of a shop page.
    public static string Variables(string? main, string? background, string look)
    {
        main ??= look switch { "bold" => "#e8371d", "soft" => "#e0708a", _ => "#5a3a2e" };
        var tone = ToOklch(main);
        background ??= look switch { "bold" => "#ffffff", "soft" => FromOklch(.985, .012, tone.H), _ => FromOklch(.985, .004, tone.H) };
        var dark = Luminance(background) < .3;
        var tint = Math.Min(tone.C * .28, .03);
        var ink = dark ? FromOklch(.965, tint * .3, tone.H) : FromOklch(.19, tint, tone.H);
        var muted = Readable(dark ? FromOklch(.72, tint * .6, tone.H) : FromOklch(.5, tint * .8, tone.H), background, 5);
        // A main colour that disappears on the background (white on white) can't carry buttons.
        if (Contrast(main, background) < 1.3) main = ink;
        var on = Contrast("#ffffff", main) >= 4.5 ? "#ffffff" : "";
        if (on == "")
        {
            var deep = dark ? FromOklch(.17, tint, tone.H) : ink;
            if (Contrast(deep, main) >= 4.6) on = deep;
            else { main = Readable(main, "#ffffff", 4.6); on = "#ffffff"; }
        }
        string Pop(double turn) => dark ? FromOklch(.34, .06, tone.H + turn) : FromOklch(.925, Math.Clamp(tone.C * .5, .035, .06), tone.H + turn);
        var set = new Dictionary<string, string>
        {
            ["bg"] = background, ["ink"] = ink, ["muted"] = muted, ["main"] = main, ["on-main"] = on,
            ["main-text"] = Readable(main, background, 4.6),
            ["pop1"] = Pop(0), ["pop2"] = Pop(70), ["pop3"] = Pop(-110),
            ["shade"] = dark ? "255 255 255" : "0 0 0",
        };
        return string.Join(";", set.Select(p => $"--{p.Key}:{p.Value}"));
    }
}
