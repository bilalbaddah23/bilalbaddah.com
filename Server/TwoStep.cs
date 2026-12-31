using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.DataProtection;

// The second step of the owner's sign-in: six digits that an app on the phone makes from a key and the time (RFC 6238,
// the same in every authenticator app). Without the phone a backup code works instead, each of them once.
sealed record TwoStep(string Key, long Last, string[] Backup)
{
    const string letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

    // Only the digits, also when they were typed with spaces or on an Arabic keyboard.
    public static string Digits(string? text) => string.Concat((text ?? "").Where(char.IsDigit).Select(c => (int)char.GetNumericValue(c)));

    // Only starts when the phone already shows the right code, so nobody is locked out by a key that never arrived there.
    public static TwoStep? Start(string? key, string? code) =>
        key is not null && Regex.IsMatch(key, @"\A[A-Z2-7]{32}\z") ? new TwoStep(key, 0, []).Use(Digits(code))?.WithNewBackup() : null;

    public TwoStep WithNewBackup() => this with { Backup = [.. Enumerable.Range(0, 8).Select(_ => RandomNumberGenerator.GetString("0123456789", 10))] };

    // Answers what is left after this code, or nothing when it is wrong or was used before.
    public TwoStep? Use(string digits)
    {
        if (digits.Length != 6)
        {
            var left = Backup.Where(code => !Same(code, digits)).ToArray();
            return left.Length < Backup.Length ? this with { Backup = left } : null;
        }
        // Also the code before and after this one, because two clocks are never exactly the same.
        var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30;
        for (var step = Math.Max(now - 1, Last + 1); step <= now + 1; step++)
            if (Same(Code(step), digits)) return this with { Last = step };
        return null;
    }

    string Code(long step)
    {
        var key = new byte[20];
        for (var bit = 0; bit < 160; bit++)
            if ((letters.IndexOf(Key[bit / 5]) >> (4 - bit % 5) & 1) == 1) key[bit / 8] |= (byte)(128 >> bit % 8);
        var time = new byte[8];
        BinaryPrimitives.WriteInt64BigEndian(time, step);
        var hash = HMACSHA1.HashData(key, time);
        var number = BinaryPrimitives.ReadInt32BigEndian(hash.AsSpan(hash[^1] & 15)) & int.MaxValue;
        return (number % 1_000_000).ToString("D6", CultureInfo.InvariantCulture);
    }

    static bool Same(string a, string b) => CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(a), Encoding.ASCII.GetBytes(b));
}

// Keeps it in the account file, encrypted, so only this server can read it.
sealed class SecondStep(AdminStore admins, IDataProtectionProvider protection)
{
    // Two more cookies, only for the sign-in page. "code": the password was right, now the code. "device": this device
    // typed a code in the last thirty days and isn't asked again.
    public const string Code = "code", Device = "device";
    readonly IDataProtector protector = protection.CreateProtector("two-step sign-in");

    // Nothing when it is off, and also when the server can't read it. Then account.Second still says that it is on.
    public TwoStep? Of(AdminAccount? account)
    {
        try { return account?.Second is { } text ? JsonSerializer.Deserialize<TwoStep>(protector.Unprotect(text)) : null; }
        catch (Exception e) when (e is CryptographicException or JsonException) { return null; }
    }

    public bool Use(string digits) => admins.Change(a => Of(a)?.Use(digits) is { } next ? a with { Second = Close(next) } : null) is not null;

    // Turns it on, off (null), or keeps new backup codes. Every other browser is signed out.
    public AdminAccount? Set(TwoStep? next) => admins.Change(a => a with { Second = next is null ? null : Close(next), Stamp = AdminAccount.NewStamp() });

    string Close(TwoStep step) => protector.Protect(JsonSerializer.Serialize(step));
}
