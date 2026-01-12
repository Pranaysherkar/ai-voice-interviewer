using System.Security.Cryptography.X509Certificates;
using System.Security.Cryptography;

namespace TeamsCallingBot.Utilities;

/// <summary>
/// Helper class for certificate management
/// Generates self-signed certificates for development use
/// </summary>
public static class CertificateHelper
{
    /// <summary>
    /// Ensure a self-signed certificate exists in the certificate store
    /// Returns the thumbprint of the certificate
    /// </summary>
    public static string EnsureSelfSignedCertificate(string subjectName)
    {
        // Check if certificate already exists
        var existingCert = FindCertificateBySubject(subjectName);
        if (existingCert != null)
        {
            return existingCert.Thumbprint;
        }

        // Generate new self-signed certificate
        using var rsa = RSA.Create(2048);
        var request = new CertificateRequest($"CN={subjectName}", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);

        // Add extensions
        request.CertificateExtensions.Add(
            new X509BasicConstraintsExtension(false, false, 0, false));
        
        request.CertificateExtensions.Add(
            new X509KeyUsageExtension(
                X509KeyUsageFlags.DigitalSignature | X509KeyUsageFlags.KeyEncipherment,
                false));

        request.CertificateExtensions.Add(
            new X509EnhancedKeyUsageExtension(
                new OidCollection { new Oid("1.3.6.1.5.5.7.3.1") }, // Server Authentication
                false));

        // Create certificate valid for 1 year
        var certificate = request.CreateSelfSigned(
            DateTimeOffset.UtcNow.AddDays(-1),
            DateTimeOffset.UtcNow.AddYears(1));

        // Store certificate in CurrentUser/Personal store
        using (var store = new X509Store(StoreName.My, StoreLocation.CurrentUser))
        {
            store.Open(OpenFlags.ReadWrite);
            store.Add(certificate);
            store.Close();
        }

        return certificate.Thumbprint;
    }

    /// <summary>
    /// Find certificate by subject name
    /// </summary>
    public static X509Certificate2? FindCertificateBySubject(string subjectName)
    {
        using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
        store.Open(OpenFlags.ReadOnly);

        var certificates = store.Certificates.Find(
            X509FindType.FindBySubjectName,
            subjectName,
            false);

        return certificates.Count > 0 ? certificates[0] : null;
    }

    /// <summary>
    /// Get certificate by thumbprint
    /// </summary>
    public static X509Certificate2? GetCertificateByThumbprint(string thumbprint)
    {
        using var store = new X509Store(StoreName.My, StoreLocation.CurrentUser);
        store.Open(OpenFlags.ReadOnly);

        var certificates = store.Certificates.Find(
            X509FindType.FindByThumbprint,
            thumbprint,
            false);

        return certificates.Count > 0 ? certificates[0] : null;
    }
}

