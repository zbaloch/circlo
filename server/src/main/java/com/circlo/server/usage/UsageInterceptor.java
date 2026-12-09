package com.circlo.server.usage;

import com.circlo.server.auth.TokenService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Counts a finished call to one of {@link UsageActions}' routes once it succeeded (200, 201 or 204; a 202 is only
 * "code emailed"). Looks at the route pattern and status only, never the URL, body or headers.
 */
@Configuration
public class UsageInterceptor implements HandlerInterceptor, WebMvcConfigurer {

    private final UsageCounter counter;

    public UsageInterceptor(UsageCounter counter) {
        this.counter = counter;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/v1/**");
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        int status = response.getStatus();
        if (!counter.enabled() || ex != null || (status != 200 && status != 201 && status != 204)) {
            return;
        }
        String action = UsageActions.of(request.getMethod(), (String) request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        if (action == null) {
            return;
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        counter.record(action, auth instanceof JwtAuthenticationToken t ? TokenService.deviceOf(t.getToken()) : null);
    }
}
