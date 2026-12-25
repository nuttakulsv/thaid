package demo;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenDecoderFactory;
import org.springframework.security.oauth2.client.oidc.authentication.OidcIdTokenValidator;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoderFactory;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@SpringBootApplication
@RestController
public class App {
    public static void main(String[] args) {
        SpringApplication.run(App.class, args);
    }

    /** Spring expects RS256, ThaID signs with ES256. Without this every login ends in invalid_id_token. */
    @Bean
    JwtDecoderFactory<ClientRegistration> idTokenDecoder(@Value("${thaid.issuer}") String issuer) {
        var factory = new OidcIdTokenDecoderFactory();
        factory.setJwsAlgorithmResolver(client -> SignatureAlgorithm.ES256);
        factory.setJwtValidatorFactory(client ->
                new DelegatingOAuth2TokenValidator<>(new OidcIdTokenValidator(client), new JwtIssuerValidator(issuer)));
        return factory;
    }

    @GetMapping("/")
    String home(@AuthenticationPrincipal OidcUser user) {
        return "สวัสดี " + user.getClaimAsString("name");
    }
}
